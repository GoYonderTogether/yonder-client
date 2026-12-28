#[cfg(any(target_os = "ios", test))]
#[derive(PartialEq)]
pub enum PlaceTransition {
    Arrival,
    Departure,
}

#[cfg(any(target_os = "ios", test))]
impl PlaceTransition {
    pub fn on_exit(self) -> bool {
        self == Self::Departure
    }
}

#[cfg(any(target_os = "ios", test))]
pub fn outcome(code: i32) -> Result<(), &'static str> {
    match code {
        0 => Ok(()),
        1 => Err("location_permission_required"),
        2 => Err("notification_permission_required"),
        3 => Err("invalid_place"),
        4 => Err("interrupted"),
        7 => Err("place_reminder_pending"),
        8 => Err("precise_location_required"),
        _ => Err("place_reminder_unavailable"),
    }
}

pub fn validate_target(local: &str, target: &str, requested_at_ms: i64) -> Result<(), &'static str> {
    if local.trim().is_empty() || local != target || requested_at_ms <= 0 {
        return Err("invalid_request");
    }
    Ok(())
}

// Core Location already checks age and rejects future timestamps. A cached fix
// inside that window can still predate the requesting device's command.
pub fn validate_sample(requested_at_ms: i64, acquired_at_ms: i64) -> Result<(), &'static str> {
    if acquired_at_ms < requested_at_ms {
        return Err("location_stale");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_requested_phone_can_take_a_fix() {
        assert_eq!(validate_target("phone", "phone", 100), Ok(()));
        assert_eq!(validate_target("mac", "phone", 100), Err("invalid_request"));
        assert_eq!(validate_target(" ", " ", 100), Err("invalid_request"));
        assert_eq!(validate_target("phone", "phone", 0), Err("invalid_request"));
    }

    #[test]
    fn a_recent_but_pre_request_fix_is_not_a_new_sample() {
        assert_eq!(validate_sample(100, 99), Err("location_stale"));
        assert_eq!(validate_sample(100, 100), Ok(()));
        assert_eq!(validate_sample(100, 101), Ok(()));
    }

    #[test]
    fn only_departure_selects_exit() {
        assert!(!PlaceTransition::Arrival.on_exit());
        assert!(PlaceTransition::Departure.on_exit());
    }

    #[test]
    fn scheduling_errors_are_not_successes() {
        assert_eq!(outcome(0), Ok(()));
        assert_eq!(outcome(1), Err("location_permission_required"));
        assert_eq!(outcome(2), Err("notification_permission_required"));
        assert_eq!(outcome(4), Err("interrupted"));
        assert_eq!(outcome(7), Err("place_reminder_pending"));
        assert_eq!(outcome(8), Err("precise_location_required"));
        assert_eq!(outcome(-1), Err("place_reminder_unavailable"));
    }
}
