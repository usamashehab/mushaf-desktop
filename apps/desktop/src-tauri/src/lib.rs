#[cfg(desktop)]
mod agents;
mod fonts;
// What a phone asks of the app, under one name whichever phone it is.
#[cfg(target_os = "android")]
#[path = "android.rs"]
mod phone;
#[cfg(target_os = "ios")]
#[path = "ios.rs"]
mod phone;
mod recite;
mod settings;
#[cfg(desktop)]
mod tray;

#[cfg(desktop)]
use tauri::Manager;

/// Started by an agent's hook: stay in the tray until there's something to show.
#[cfg(desktop)]
const BACKGROUND: &str = "--background";

/// The coding agents and the tray: a computer has them, a phone doesn't.
#[cfg(desktop)]
fn with_agents(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    use tauri::WindowEvent;

    let background = std::env::args().any(|arg| arg == BACKGROUND);
    builder
        // First, so a second launch only brings the open window forward.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if !args.iter().any(|arg| arg == BACKGROUND) {
                agents::show_window(app, true);
            }
        }))
        .plugin(tauri_plugin_notification::init())
        .setup(move |app| {
            let handle = app.handle();
            let stored = settings::read(handle);
            app.manage(agents::Agents::new(&stored, tray::load_pause(handle)));
            let has_tray = tray::create(handle);
            if let Some(window) = app.get_webview_window("main") {
                if has_tray {
                    // Closing hides to the tray, so agents can bring the Mushaf back.
                    let hide = window.clone();
                    window.on_window_event(move |event| {
                        if let WindowEvent::CloseRequested { api, .. } = event {
                            api.prevent_close();
                            let _ = hide.hide();
                        }
                    });
                }
                if !background || !has_tray {
                    agents::show_window(handle, true);
                }
            }
            agents::write_locator(handle);
            agents::start(handle);
            Ok(())
        })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = with_agents(builder);
    #[cfg(target_os = "ios")]
    let builder = builder.setup(|app| {
        phone::clear_top_edge(app.handle());
        phone::follow_turns(app.handle());
        Ok(())
    });
    #[cfg(target_os = "android")]
    let builder = builder.plugin(phone::plugin());
    builder
        .register_asynchronous_uri_scheme_protocol("mushaf", fonts::protocol)
        .manage(recite::Recite::default())
        .invoke_handler(tauri::generate_handler![
            fonts::fonts_missing,
            fonts::download_fonts,
            settings::load_settings,
            settings::save_settings,
            #[cfg(desktop)]
            agents::agent_state,
            #[cfg(desktop)]
            agents::take_open_place,
            #[cfg(desktop)]
            agents::pause_alerts,
            #[cfg(desktop)]
            agents::integrations_status,
            #[cfg(desktop)]
            agents::integrations_set,
            recite::model::recite_model,
            recite::model::download_recite_model,
            recite::recite_warm,
            recite::recite_start,
            recite::recite_stop,
            recite::recite_leave,
            recite::chime::recite_chime,
            recite::takes::recitals,
            recite::takes::save_recital,
            recite::takes::delete_recital,
            recite::takes::recital_sound,
        ])
        .build(tauri::generate_context!())
        .expect("Mushaf could not start")
        .run(|app, event| match event {
            tauri::RunEvent::Ready => recite::takes::sweep_all(app),
            tauri::RunEvent::Exit => recite::shut_down(app),
            _ => {}
        });
}
