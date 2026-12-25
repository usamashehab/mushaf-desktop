# On a Mac, whisper-rs-sys links ggml's Accelerate library whatever it builds for, and for
# Android there is none: an empty one stands in for it. Run by CMake as whisper.cpp is
# configured (`CMAKE_PROJECT_INCLUDE` in config.toml).
if(ANDROID)
  file(WRITE "${CMAKE_BINARY_DIR}/libggml-blas.a" "!<arch>\n")
endif()
