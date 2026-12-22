use std::fs;
use std::path::{Path, PathBuf};
#[cfg(desktop)]
use std::process::Command;
use tauri::{AppHandle, Manager};

/// `<app data dir>/library`: imported documents are copied here so the app
/// owns its files (drawings and highlights never depend on the original).
fn library_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("library");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    dir.canonicalize().map_err(|e| e.to_string())
}

fn is_inside(dir: &Path, p: &Path) -> bool {
    p.canonicalize().map(|c| c.starts_with(dir)).unwrap_or(false)
}

#[tauri::command]
fn get_library_dir(app: AppHandle) -> Result<String, String> {
    Ok(library_dir(&app)?.to_string_lossy().into_owned())
}

/// Copy a document into the library as `<id>.<ext>` and return the new path.
/// The source file is only read, never moved or modified.
#[tauri::command]
fn import_to_library(app: AppHandle, src: String, id: String) -> Result<String, String> {
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("invalid id".into());
    }
    let dir = library_dir(&app)?;
    let src_path = PathBuf::from(&src);
    if !src_path.is_file() {
        return Err(format!("file not found: {src}"));
    }
    if is_inside(&dir, &src_path) {
        return Ok(src); // already managed by the library
    }
    let name = src_path
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let ext = if name.ends_with(".fb2.zip") {
        "fbz".to_string()
    } else {
        src_path
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .filter(|e| e.chars().all(|c| c.is_ascii_alphanumeric()) && e.len() <= 8)
            .unwrap_or_else(|| "bin".into())
    };
    let dest = dir.join(format!("{id}.{ext}"));
    // copy to a temp name first so an interrupted copy never leaves a broken book
    let tmp = dir.join(format!("{id}.{ext}.part"));
    fs::copy(&src_path, &tmp).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &dest).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })?;
    Ok(dest.to_string_lossy().into_owned())
}

/// Delete a document copy. Refuses anything outside the library folder.
#[tauri::command]
fn remove_from_library(app: AppHandle, path: String) -> Result<(), String> {
    let dir = library_dir(&app)?;
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Ok(());
    }
    if !is_inside(&dir, &p) {
        return Ok(()); // an original file outside the library: never touch it
    }
    fs::remove_file(&p).map_err(|e| e.to_string())
}

/// Mobile has no file manager to reveal files in (the UI hides this action).
#[cfg(mobile)]
#[tauri::command]
fn reveal_in_folder(_path: String) -> Result<(), String> {
    Err("not supported on mobile".into())
}

/// Show a file (or folder) in the system file manager.
#[cfg(desktop)]
#[tauri::command]
fn reveal_in_folder(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    #[cfg(target_os = "macos")]
    let res = Command::new("open").arg("-R").arg(p).spawn();
    #[cfg(target_os = "windows")]
    let res = Command::new("explorer").arg(format!("/select,{}", p.display())).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let res = Command::new("xdg-open")
        .arg(if p.is_dir() { p } else { p.parent().unwrap_or(p) })
        .spawn();
    res.map(|_| ()).map_err(|e| e.to_string())
}

/// Open an http(s)/mailto link from a book in the default browser.
#[tauri::command]
fn open_url(app: AppHandle, url: String) -> Result<(), String> {
    if !(url.starts_with("http://") || url.starts_with("https://") || url.starts_with("mailto:")) {
        return Err("unsupported url".into());
    }
    open_external(&app, &url)
}

#[cfg(mobile)]
fn open_external(app: &AppHandle, url: &str) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[cfg(desktop)]
fn open_external(_app: &AppHandle, url: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let res = Command::new("open").arg(url).spawn();
    #[cfg(target_os = "windows")]
    let res = Command::new("rundll32").args(["url.dll,FileProtocolHandler", url]).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let res = Command::new("xdg-open").arg(url).spawn();
    res.map(|_| ()).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init());
    // Android/iOS: links from books open in the system browser through the opener plugin.
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_opener::init());
    builder
        .invoke_handler(tauri::generate_handler![
            get_library_dir,
            import_to_library,
            remove_from_library,
            reveal_in_folder,
            open_url
        ])
        .run(tauri::generate_context!())
        .expect("error while running Shelf Reader");
}
