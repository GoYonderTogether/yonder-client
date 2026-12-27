use serde_json::Value;
use std::ffi::{c_char, c_void, CStr, CString};
use tauri::async_runtime::{channel, Sender};

type Results = Result<Value, &'static str>;

extern "C" {
    fn yonder_search_places(
        query: *const c_char,
        centered: bool,
        latitude: f64,
        longitude: f64,
        context: *mut c_void,
        reply: extern "C" fn(*mut c_void, *const c_char),
    );
}

extern "C" fn receive(context: *mut c_void, json: *const c_char) {
    // MapKit passes a borrowed UTF-8 string during this one callback.
    let sender = unsafe { Box::from_raw(context.cast::<Sender<Results>>()) };
    let results = if json.is_null() {
        Err("place_search_unavailable")
    } else {
        serde_json::from_slice(unsafe { CStr::from_ptr(json) }.to_bytes())
            .map_err(|_| "place_search_unavailable")
    };
    let _ = sender.try_send(results);
}

#[tauri::command]
pub(super) async fn search_places(
    query: String,
    latitude: Option<f64>,
    longitude: Option<f64>,
) -> Results {
    let query = query.trim();
    if query.is_empty() || query.chars().count() > 256 {
        return Err("invalid_request");
    }
    let query = CString::new(query).map_err(|_| "invalid_request")?;
    let (centered, lat, lon) = match (latitude, longitude) {
        (None, None) => (false, 0.0, 0.0),
        (Some(lat), Some(lon))
            if (-90.0..=90.0).contains(&lat) && (-180.0..=180.0).contains(&lon) =>
        {
            (true, lat, lon)
        }
        _ => return Err("invalid_request"),
    };
    let (sender, mut response) = channel::<Results>(1);
    unsafe {
        yonder_search_places(
            query.as_ptr(),
            centered,
            lat,
            lon,
            Box::into_raw(Box::new(sender)).cast(),
            receive,
        );
    }
    response
        .recv()
        .await
        .unwrap_or(Err("place_search_unavailable"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invalid_requests_never_reach_mapkit() {
        for (text, lat, lon) in [
            (" ", None, None),
            ("a\0b", None, None),
            ("cafe", Some(0.0), None),
            ("cafe", Some(f64::NAN), Some(0.0)),
            ("cafe", Some(0.0), Some(-181.0)),
        ] {
            assert_eq!(
                tauri::async_runtime::block_on(search_places(text.into(), lat, lon)),
                Err("invalid_request")
            );
        }
    }

    #[test]
    fn empty_results_are_distinct_from_provider_errors() {
        let (sender, mut response) = channel::<Results>(1);
        receive(Box::into_raw(Box::new(sender)).cast(), c"[]".as_ptr());
        assert_eq!(response.try_recv().unwrap(), Ok(serde_json::json!([])));
        let (sender, mut response) = channel::<Results>(1);
        receive(Box::into_raw(Box::new(sender)).cast(), std::ptr::null());
        assert_eq!(
            response.try_recv().unwrap(),
            Err("place_search_unavailable")
        );
    }
}
