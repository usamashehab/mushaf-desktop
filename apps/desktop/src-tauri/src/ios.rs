//! What iOS asks of an app that the desktops don't: leave to use the mic, an audio
//! session set up before sound goes in or out, a screen kept lit while the reciter
//! recites without touching it, and downloads left out of the iCloud backup.

use std::ffi::{c_char, c_int, c_void};
use std::path::Path;
use std::sync::{mpsc, Once, OnceLock};
use std::time::Duration;

use block2::RcBlock;
use dispatch2::DispatchQueue;
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Bool, Imp, Sel};
use objc2::{msg_send, sel, MainThreadMarker};
use objc2_avf_audio::{
    AVAudioSession, AVAudioSessionCategoryOptions, AVAudioSessionCategoryPlayAndRecord, AVAudioSessionSetActiveOptions,
};
use objc2_foundation::{NSNumber, NSString, NSURLIsExcludedFromBackupKey, NSURL};
use objc2_ui_kit::{UIApplication, UIDevice, UIUserInterfaceIdiom, UIUserInterfaceStyle};
use tauri::{AppHandle, Manager, Runtime, WindowEvent};

#[link(name = "Metal", kind = "framework")]
extern "C" {
    fn MTLCreateSystemDefaultDevice() -> *mut AnyObject;
}

extern "C" {
    fn sysctlbyname(name: *const c_char, old: *mut c_void, old_size: *mut usize, new: *mut c_void, new_size: usize) -> c_int;
}

/// Whether the GPU has the matrix arithmetic whisper.cpp needs (an A14's or later). On an
/// older one it takes 20 s to make ready, and then the processor does the work anyway.
pub fn gpu_can_hear() -> bool {
    /// `MTLGPUFamilyApple7`.
    const APPLE_7: isize = 1007;
    // SAFETY: the function gives a device retained, or null; `supportsFamily:` takes any
    // family's number.
    unsafe {
        Retained::from_raw(MTLCreateSystemDefaultDevice()).is_some_and(|device| msg_send![&*device, supportsFamily: APPLE_7])
    }
}

/// Whether the processor has the dot products the speech model is compiled for (an A13's
/// or later): on an older one the model would crash the app.
pub fn can_hear() -> Result<(), String> {
    let mut has: c_int = 0;
    let mut size = std::mem::size_of::<c_int>();
    // SAFETY: `size` is the size of `has`, which the answer fits.
    let status = unsafe {
        sysctlbyname(c"hw.optional.arm.FEAT_DotProd".as_ptr(), (&raw mut has).cast(), &mut size, std::ptr::null_mut(), 0)
    };
    if status == 0 && has != 0 {
        Ok(())
    } else {
        Err("this device is too old to hear a recital: it takes an iPhone 11 or later".into())
    }
}

/// Has Core ML run the speech model's encoder on the processor alone. whisper.cpp asks for
/// "all" units, and Core ML then takes an A13's Neural Engine, which is five times slower
/// at it than the processor's matrix unit, and slower still to make ready. whisper.cpp has
/// no setting for it, so the asking is answered here; nothing else in the app uses Core ML.
pub fn keep_core_ml_on_the_processor() {
    type SetUnits = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, isize);
    static ORIGINAL: OnceLock<SetUnits> = OnceLock::new();
    unsafe extern "C-unwind" fn processor_only(this: *mut AnyObject, selector: Sel, _units: isize) {
        /// `MLComputeUnitsCPUOnly`.
        const CPU_ONLY: isize = 0;
        if let Some(original) = ORIGINAL.get() {
            // SAFETY: the method's own implementation, called as it was.
            unsafe { original(this, selector, CPU_ONLY) }
        }
    }
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let Some(method) = AnyClass::get(c"MLModelConfiguration").and_then(|class| class.instance_method(sel!(setComputeUnits:))) else {
            return;
        };
        // SAFETY: both are `-[MLModelConfiguration setComputeUnits:]`, taking an NSInteger;
        // the original is kept before the new one can be called.
        unsafe {
            let _ = ORIGINAL.set(std::mem::transmute::<Imp, SetUnits>(method.implementation()));
            method.set_implementation(std::mem::transmute::<SetUnits, Imp>(processor_only));
        }
    });
}

/// Asks for the mic, the first time with the system's own dialog; waits for the answer.
fn may_record() -> bool {
    let (answer_tx, answer_rx) = mpsc::channel();
    let answer = RcBlock::new(move |granted: Bool| {
        let _ = answer_tx.send(granted.as_bool());
    });
    // SAFETY: the block may be called on any thread; it only sends on a channel.
    // Its replacement, AVAudioApplication's, is iOS 17's; the app runs on 16.4 too.
    #[allow(deprecated)]
    unsafe { AVAudioSession::sharedInstance().requestRecordPermission(&answer) };
    // The reader may take a while over the dialog.
    answer_rx.recv_timeout(Duration::from_secs(120)).unwrap_or(false)
}

/// Asks for the mic, the first time with the system's own dialog.
pub fn ask_for_mic<R: Runtime>(_app: &AppHandle<R>) -> Result<(), String> {
    if may_record() {
        Ok(())
    } else {
        Err("the microphone is not allowed: turn it on in Settings › Privacy & Security › Microphone".into())
    }
}

/// Readies the audio session for a recital: the mic in, the mistakes' chime out by the
/// loudspeaker or the headphones. Bluetooth headphones play but don't listen: their mic
/// is of telephone quality, and the model hears the phone's own better.
pub fn open_audio<R: Runtime>(_app: &AppHandle<R>) -> Result<(), String> {
    // SAFETY: plain calls on the shared session, with constants of the system's.
    unsafe {
        let session = AVAudioSession::sharedInstance();
        let category = AVAudioSessionCategoryPlayAndRecord.ok_or("this device cannot record")?;
        session
            .setCategory_withOptions_error(
                category,
                AVAudioSessionCategoryOptions::DefaultToSpeaker | AVAudioSessionCategoryOptions::AllowBluetoothA2DP,
            )
            .and_then(|()| session.setActive_error(true))
            .map_err(|error| format!("the microphone would not open: {}", error.localizedDescription()))
    }
}

/// Gives the audio back, so music the recital had silenced goes on.
pub fn close_audio<R: Runtime>(_app: &AppHandle<R>) {
    // SAFETY: as above. It fails while something still plays; then it is not ours to close.
    let _ = unsafe {
        AVAudioSession::sharedInstance().setActive_withOptions_error(false, AVAudioSessionSetActiveOptions::NotifyOthersOnDeactivation)
    };
}

/// Keeps the screen from locking, or lets it again.
pub fn keep_awake<R: Runtime>(app: &AppHandle<R>, on: bool) {
    let _ = app.run_on_main_thread(move || {
        if let Some(main) = MainThreadMarker::new() {
            UIApplication::sharedApplication(main).setIdleTimerDisabled(on);
        }
    });
}

/// The clock and battery drawn over the page: light over a dark theme and dark over a
/// light one, whatever the system's own; with the theme that follows the system, its.
pub fn follow_theme<R: Runtime>(app: &AppHandle<R>, settings: &serde_json::Value) {
    let style = match settings.get("theme").and_then(|theme| theme.as_str()) {
        Some("auto") => UIUserInterfaceStyle::Unspecified,
        Some("night" | "forest" | "black") => UIUserInterfaceStyle::Dark,
        _ => UIUserInterfaceStyle::Light,
    };
    let _ = app.run_on_main_thread(move || {
        if let Some(main) = MainThreadMarker::new() {
            #[allow(deprecated)] // The app has one scene, and all its windows are wanted.
            for window in UIApplication::sharedApplication(main).windows() {
                window.setOverrideUserInterfaceStyle(style);
            }
        }
    });
}

/// Has the window follow the phone as it turns, and the clock and battery go while it is
/// on its side, where the page is short and they would lie over its first line.
///
/// The window library makes the window while its scene is still connecting, and the window
/// then never learns which way up it is: on its side it keeps an upright phone's margins,
/// and the notch covers the page. Given its controller again once it is up, it asks.
pub fn follow_turns<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window("main") else { return };
    // In the main queue's next turn, when the window is up, or through with turning.
    DispatchQueue::main().exec_async(settle_windows);
    window.on_window_event(|event| {
        if matches!(event, WindowEvent::Resized(_)) {
            DispatchQueue::main().exec_async(settle_windows);
        }
    });
}

fn settle_windows() {
    static GIVEN_AGAIN: Once = Once::new();
    let Some(main) = MainThreadMarker::new() else { return };
    let is_phone = UIDevice::currentDevice(main).userInterfaceIdiom() == UIUserInterfaceIdiom::Phone;
    #[allow(deprecated)] // The app has one scene, and all its windows are wanted.
    for window in UIApplication::sharedApplication(main).windows() {
        let Some(controller) = window.rootViewController() else { continue };
        if window.isHidden() || window.windowScene().is_none() {
            continue;
        }
        GIVEN_AGAIN.call_once(|| {
            window.setRootViewController(None);
            window.setRootViewController(Some(&controller));
        });
        // An iPad has the room for the clock.
        let size = window.bounds().size;
        let is_hidden = is_phone && size.width > size.height;
        // SAFETY: on the main thread; asked only of a controller that has it, the window
        // library's own, and it takes a BOOL.
        unsafe {
            let can_hide: bool = msg_send![&*controller, respondsToSelector: sel!(setPrefersStatusBarHidden:)];
            if can_hide {
                let _: () = msg_send![&*controller, setPrefersStatusBarHidden: is_hidden];
            }
        }
    }
}

/// Takes away the haze iOS 26 and later lay under the clock: the bar is drawn up to the
/// top already, and the haze keeps the colour the page opened with, grey over a dark theme.
pub fn clear_top_edge<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window("main") else { return };
    let _ = window.with_webview(|webview| {
        let view: *mut AnyObject = webview.inner().cast();
        // SAFETY: on the main thread, with the window's live WKWebView; `topEdgeEffect`
        // is asked for only where the system has it.
        unsafe {
            let scroll: Retained<AnyObject> = msg_send![view, scrollView];
            let has_effect: bool = msg_send![&*scroll, respondsToSelector: sel!(topEdgeEffect)];
            if has_effect {
                let effect: Retained<AnyObject> = msg_send![&*scroll, topEdgeEffect];
                let _: () = msg_send![&*effect, setHidden: true];
            }
        }
    });
}

/// Leaves a folder out of the backup: what it holds can be downloaded again.
pub fn leave_out_of_backup(folder: &Path) {
    let url = NSURL::fileURLWithPath(&NSString::from_str(&folder.to_string_lossy()));
    // SAFETY: the key takes a boolean number.
    if let Err(error) = unsafe { url.setResourceValue_forKey_error(Some(&NSNumber::new_bool(true)), NSURLIsExcludedFromBackupKey) } {
        eprintln!("backup: {}: {}", folder.display(), error.localizedDescription());
    }
}
