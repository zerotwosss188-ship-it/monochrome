//! Launch-at-startup support (Windows per-user Run registry key).

use std::path::Path;

pub const START_MINIMIZED_ARG: &str = "--minimized";
const RUN_SUBKEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_VALUE_NAME: &str = "Monochrome";

/// Builds the Run key command line: quoted executable path plus the flag that
/// tells Monochrome to start hidden in the system tray.
pub fn autostart_command(exe: &Path) -> String {
    let exe = exe.to_string_lossy();
    let clean: String = exe
        .chars()
        .filter(|c| !matches!(c, '\r' | '\n' | '"'))
        .collect();
    format!("\"{}\" {}", clean.trim(), START_MINIMIZED_ARG)
}

/// Checks whether the stored value still launches this executable.
pub fn commands_match(stored: &str, expected: &str) -> bool {
    stored.trim().eq_ignore_ascii_case(expected.trim())
}

/// Reports whether Monochrome is registered to launch at sign-in.
#[tauri::command]
pub fn get_autostart_enabled() -> Result<bool, String> {
    let exe = std::env::current_exe()
        .map_err(|_| "Could not locate the Monochrome executable".to_string())?;
    let expected = autostart_command(&exe);
    match platform::read_value() {
        Ok(Some(stored)) => Ok(commands_match(&stored, &expected)),
        Ok(None) => Ok(false),
        Err(e) => Err(format!("Could not read startup setting: {e}")),
    }
}

/// Registers or removes the per-user Run entry. Returns the resulting state.
#[tauri::command]
pub fn set_autostart_enabled(enabled: bool) -> Result<bool, String> {
    if enabled {
        let exe = std::env::current_exe()
            .map_err(|_| "Could not locate the Monochrome executable".to_string())?;
        platform::write_value(&autostart_command(&exe))
            .map_err(|e| format!("Could not enable startup launch: {e}"))?;
        Ok(true)
    } else {
        platform::delete_value()
            .map_err(|e| format!("Could not disable startup launch: {e}"))?;
        Ok(false)
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use std::ffi::{c_void, OsStr};
    use std::io;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    type Hkey = isize;
    type Lstatus = i32;

    const HKEY_CURRENT_USER: Hkey = 0x8000_0001usize as Hkey;
    const KEY_QUERY_VALUE: u32 = 0x0001;
    const KEY_SET_VALUE: u32 = 0x0002;
    const REG_SZ: u32 = 1;
    const REG_EXPAND_SZ: u32 = 2;
    const ERROR_SUCCESS: Lstatus = 0;
    const ERROR_FILE_NOT_FOUND: Lstatus = 2;
    const MAX_VALUE_BYTES: u32 = 32 * 1024;

    #[link(name = "advapi32")]
    extern "system" {
        fn RegOpenKeyExW(
            hkey: Hkey,
            lp_sub_key: *const u16,
            ul_options: u32,
            sam_desired: u32,
            phk_result: *mut Hkey,
        ) -> Lstatus;
        fn RegCreateKeyExW(
            hkey: Hkey,
            lp_sub_key: *const u16,
            reserved: u32,
            lp_class: *const u16,
            options: u32,
            sam_desired: u32,
            security: *const c_void,
            phk_result: *mut Hkey,
            disposition: *mut u32,
        ) -> Lstatus;
        fn RegSetValueExW(
            hkey: Hkey,
            lp_value_name: *const u16,
            reserved: u32,
            dw_type: u32,
            lp_data: *const u8,
            cb_data: u32,
        ) -> Lstatus;
        fn RegQueryValueExW(
            hkey: Hkey,
            lp_value_name: *const u16,
            lp_reserved: *mut u32,
            lp_type: *mut u32,
            lp_data: *mut u8,
            lpcb_data: *mut u32,
        ) -> Lstatus;
        fn RegDeleteValueW(hkey: Hkey, lp_value_name: *const u16) -> Lstatus;
        fn RegCloseKey(hkey: Hkey) -> Lstatus;
    }

    fn wide(value: &str) -> Vec<u16> {
        OsStr::new(value)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    struct Key(Hkey);
    impl Drop for Key {
        fn drop(&mut self) {
            unsafe {
                RegCloseKey(self.0);
            }
        }
    }

    fn open_key(subkey: &str, access: u32) -> io::Result<Option<Key>> {
        let path = wide(subkey);
        let mut key: Hkey = 0;
        let status = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, path.as_ptr(), 0, access, &mut key) };
        if status == ERROR_SUCCESS {
            Ok(Some(Key(key)))
        } else if status == ERROR_FILE_NOT_FOUND {
            Ok(None)
        } else {
            Err(io::Error::from_raw_os_error(status))
        }
    }

    pub(super) fn read_named(value_name: &str) -> io::Result<Option<String>> {
        let Some(key) = open_key(super::RUN_SUBKEY, KEY_QUERY_VALUE)? else {
            return Ok(None);
        };
        let name = wide(value_name);
        let mut kind: u32 = 0;
        let mut size: u32 = 0;
        let mut status = unsafe {
            RegQueryValueExW(
                key.0,
                name.as_ptr(),
                ptr::null_mut(),
                &mut kind,
                ptr::null_mut(),
                &mut size,
            )
        };
        if status == ERROR_FILE_NOT_FOUND {
            return Ok(None);
        }
        if status != ERROR_SUCCESS {
            return Err(io::Error::from_raw_os_error(status));
        }
        if (kind != REG_SZ && kind != REG_EXPAND_SZ) || size == 0 || size > MAX_VALUE_BYTES {
            return Ok(None);
        }
        let mut buf = vec![0u16; (size as usize + 1) / 2];
        let mut bytes = size;
        status = unsafe {
            RegQueryValueExW(
                key.0,
                name.as_ptr(),
                ptr::null_mut(),
                &mut kind,
                buf.as_mut_ptr() as *mut u8,
                &mut bytes,
            )
        };
        if status != ERROR_SUCCESS {
            return Err(io::Error::from_raw_os_error(status));
        }
        let mut len = (bytes as usize / 2).min(buf.len());
        while len > 0 && buf[len - 1] == 0 {
            len -= 1;
        }
        Ok(Some(String::from_utf16_lossy(&buf[..len])))
    }

    pub(super) fn write_named(value_name: &str, value: &str) -> io::Result<()> {
        let path = wide(super::RUN_SUBKEY);
        let mut key: Hkey = 0;
        let status = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                path.as_ptr(),
                0,
                ptr::null(),
                0,
                KEY_SET_VALUE,
                ptr::null(),
                &mut key,
                ptr::null_mut(),
            )
        };
        if status != ERROR_SUCCESS {
            return Err(io::Error::from_raw_os_error(status));
        }
        let key = Key(key);
        let name = wide(value_name);
        let data = wide(value);
        let status = unsafe {
            RegSetValueExW(
                key.0,
                name.as_ptr(),
                0,
                REG_SZ,
                data.as_ptr() as *const u8,
                (data.len() * 2) as u32,
            )
        };
        if status != ERROR_SUCCESS {
            return Err(io::Error::from_raw_os_error(status));
        }
        Ok(())
    }

    pub(super) fn delete_named(value_name: &str) -> io::Result<()> {
        let Some(key) = open_key(super::RUN_SUBKEY, KEY_SET_VALUE)? else {
            return Ok(());
        };
        let name = wide(value_name);
        let status = unsafe { RegDeleteValueW(key.0, name.as_ptr()) };
        if status == ERROR_SUCCESS || status == ERROR_FILE_NOT_FOUND {
            Ok(())
        } else {
            Err(io::Error::from_raw_os_error(status))
        }
    }

    pub(super) fn read_value() -> io::Result<Option<String>> {
        read_named(super::RUN_VALUE_NAME)
    }

    pub(super) fn write_value(value: &str) -> io::Result<()> {
        write_named(super::RUN_VALUE_NAME, value)
    }

    pub(super) fn delete_value() -> io::Result<()> {
        delete_named(super::RUN_VALUE_NAME)
    }
}

#[cfg(not(target_os = "windows"))]
mod platform {
    use std::io;

    pub(super) fn read_value() -> io::Result<Option<String>> {
        Ok(None)
    }

    pub(super) fn write_value(_value: &str) -> io::Result<()> {
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "launch at startup is only available on Windows",
        ))
    }

    pub(super) fn delete_value() -> io::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_quoted_startup_command() {
        let cmd = autostart_command(Path::new("C:\\Program Files\\Monochrome\\monochrome.exe"));
        assert_eq!(
            cmd,
            "\"C:\\Program Files\\Monochrome\\monochrome.exe\" --minimized"
        );
    }

    #[test]
    fn compares_stored_commands_case_insensitively() {
        let expected = "\"C:\\Program Files\\Monochrome\\monochrome.exe\" --minimized";
        assert!(commands_match(expected, expected));
        assert!(commands_match("  \"c:\\program files\\monochrome\\MONOCHROME.EXE\" --minimized  ", expected));
        assert!(!commands_match("\"C:\\Old\\monochrome.exe\" --minimized", expected));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn registry_round_trip_uses_isolated_value() {
        use std::process;

        struct Cleanup(String);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = platform::delete_named(&self.0);
            }
        }

        let name = format!("MonochromeAutostartTest_{}", process::id());
        let _cleanup = Cleanup(name.clone());
        let _ = platform::delete_named(&name);

        assert_eq!(platform::read_named(&name).unwrap(), None);
        let sample = "\"C:\\Program Files\\Monochrome\\monochrome.exe\" --minimized";
        platform::write_named(&name, sample).unwrap();
        assert_eq!(platform::read_named(&name).unwrap().as_deref(), Some(sample));
        platform::delete_named(&name).unwrap();
        assert_eq!(platform::read_named(&name).unwrap(), None);
    }
}
