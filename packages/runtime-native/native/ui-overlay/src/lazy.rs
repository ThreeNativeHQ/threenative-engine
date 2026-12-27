//! WebKitGTK and libsoup, which not every Linux system has: loaded when a page needs them, not when the game starts.
//! The player's functions of these names jump through a table (`scripts/lazy-webkitgtk.mjs`), and this fills it. A
//! program that links the two libraries, as this crate's tests do, gives no table.

use std::ffi::{c_char, c_int, c_void, CStr};
use std::sync::Mutex;

extern "C" {
    fn dlopen(name: *const c_char, flags: c_int) -> *mut c_void;
    fn dlsym(library: *mut c_void, name: *const c_char) -> *mut c_void;
}
const RTLD_NOW: c_int = 2;

static TABLE: Mutex<Option<(usize, usize)>> = Mutex::new(None);

/// The names, with a null at the end, and the table with one place for each.
#[no_mangle]
pub extern "C" fn tn_ui_overlay_set_lazy(names: *const *const c_char, slots: *mut *mut c_void) {
    *TABLE.lock().unwrap_or_else(|error| error.into_inner()) =
        Some((names as usize, slots as usize));
}

/// Fills in the functions that start with `prefix` from `library`. When it is an error, none of them may be called.
pub fn load(prefix: &str, library: &CStr) -> Result<(), String> {
    let Some((names, slots)) = *TABLE.lock().unwrap_or_else(|error| error.into_inner()) else {
        return Ok(());
    };
    // SAFETY: the player gives both for its whole life, and only this fills the table, before the first call through it.
    unsafe {
        let opened = dlopen(library.as_ptr(), RTLD_NOW);
        if opened.is_null() {
            return Err(format!("{} is not installed", library.to_string_lossy()));
        }
        let mut name = names as *const *const c_char;
        let mut slot = slots as *mut *mut c_void;
        while !(*name).is_null() {
            if CStr::from_ptr(*name)
                .to_bytes()
                .starts_with(prefix.as_bytes())
            {
                *slot = dlsym(opened, *name);
                if (*slot).is_null() {
                    return Err(format!(
                        "{} has no {}",
                        library.to_string_lossy(),
                        CStr::from_ptr(*name).to_string_lossy()
                    ));
                }
            }
            name = name.add(1);
            slot = slot.add(1);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn functions_come_from_the_library_when_a_page_asks_for_them() {
        let names = [
            c"soup_get_major_version".as_ptr(),
            c"jsc_none".as_ptr(),
            std::ptr::null(),
        ];
        let mut slots = [std::ptr::null_mut::<c_void>(); 2];
        assert_eq!(
            load("soup_", c"libnone.so"),
            Ok(()),
            "linked, so nothing to load"
        );
        tn_ui_overlay_set_lazy(names.as_ptr(), slots.as_mut_ptr());
        let loaded = load("soup_", c"libsoup-3.0.so.0");
        let no_library = load("soup_", c"libnone.so");
        let no_function = load("jsc_", c"libsoup-3.0.so.0");
        *TABLE.lock().unwrap() = None;
        assert_eq!(loaded, Ok(()));
        assert!(!slots[0].is_null() && slots[1].is_null());
        assert!(no_library.unwrap_err().contains("not installed"));
        assert!(no_function.unwrap_err().contains("jsc_none"));
    }
}
