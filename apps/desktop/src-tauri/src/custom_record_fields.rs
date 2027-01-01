//! Optional private record fields. The package entry hash does not authenticate the manifest.
use serde_json::{Map, Value};

fn fields(value: &Value, names: &[&str]) -> bool {
    value.as_object().is_some_and(|row| row.keys().all(|key| names.contains(&key.as_str())))
}

fn digest(value: &Value) -> Option<&str> {
    value.as_str().filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}

/// Must match customRecordScope in the shared protocol. Do not accept delimiters in local
/// names: editing a manifest does not change the entry hash.
pub fn scope(name: &str, spec: &Value) -> Option<String> {
    if name.contains(':') { return None; }
    let mut key = name.to_string();
    if let Some(preset) = spec.get("preset") {
        let value = preset.as_str()?;
        if value.contains(':') { return None; }
        key.push_str(&format!(":{value}"));
    }
    if let Some(identity) = spec.get("recordIdentity") {
        if identity["version"] != 1 || !fields(identity, &["version", "scope"]) { return None; }
        key.push_str(&format!(":identity-v1:{}", digest(&identity["scope"])?));
    }
    if let Some(people) = spec.get("people") {
        let max = people["maxScope"].as_str()?;
        if !matches!(max, "account" | "thread") || people["version"] != 1
            || !fields(people, &["version", "maxScope", "roles"]) { return None; }
        let mut roles = people["roles"].as_array()?.iter().map(Value::as_str).collect::<Option<Vec<_>>>()?;
        if roles.is_empty() || roles.iter().any(|r| r.is_empty() || !r.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')) {
            return None;
        }
        roles.sort_unstable();
        key.push_str(&format!(":people-v1:{max}:{}", roles.join(",")));
    }
    Some(key)
}

/// No opaque extension maps travel from the package. Only the reviewed version and
/// fields are forwarded. The server validates the grant and account again.
pub fn copy_checked(row: &Map<String, Value>, spec: &Value, out: &mut Map<String, Value>) -> Result<(), String> {
    if row.contains_key("recordIdentity") || spec.get("recordIdentity").is_some() {
        let key = row.get("recordIdentity").ok_or("invalid_record_identity")?;
        if spec["recordFormat"] != "text" || spec["recordIdentity"]["version"] != 1 || key["version"] != 1
            || !fields(key, &["version", "scope", "threadId", "nativeId", "idScope", "revision"])
            || digest(&key["scope"]).is_none() || key["scope"] != spec["recordIdentity"]["scope"]
            || digest(&key["threadId"]).is_none() || !row.get("context").is_some_and(|c| c["thread"]["id"] == key["threadId"])
            || !matches!(key["idScope"].as_str(), Some("thread" | "account"))
            || !key["nativeId"].as_str().is_some_and(|s| !s.is_empty() && s.len() <= 200
                && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"_.:-".contains(&b)))
            || !key.get("revision").is_none_or(|v| v.as_u64().is_some_and(|n| n <= 9_007_199_254_740_991))
        {
            return Err("invalid_record_identity".into());
        }
        out.insert("recordIdentity".into(), key.clone());
    }
    let Some(people) = row.get("people") else { return Ok(()) };
    let grant = &spec["people"];
    let allowed = grant["roles"].as_array().ok_or("invalid_record_people")?;
    let rows = people["roles"].as_array().ok_or("invalid_record_people")?;
    if spec["recordFormat"] != "text" || grant["version"] != 1 || people["version"] != 1
        || !fields(people, &["version", "roles"]) || rows.is_empty() || rows.len() > 64 {
        return Err("invalid_record_people".into());
    }
    for item in rows {
        let actor = &item["actor"];
        let scope = match item["scope"].as_str() {
            Some("thread") => row.get("context").is_some_and(|c| c.get("thread").is_some()),
            Some("account") => grant["maxScope"] == "account",
            _ => false,
        };
        if !scope || !allowed.contains(&item["role"]) || !fields(item, &["role", "scope", "actor"])
            || !fields(actor, &["id", "name"]) || !actor["id"].as_str().is_some_and(|s| !s.is_empty()
                && s.len() <= 200 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b)))
            || !actor["name"].as_str().is_some_and(|s| !s.is_empty() && s.trim() == s
                && s.chars().count() <= 200 && !s.chars().any(char::is_control))
        {
            return Err("invalid_record_people".into());
        }
    }
    out.insert("people".into(), people.clone());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn role_scope_is_bound_to_the_grant_and_rechecked_on_output() {
        let mut spec = json!({"recordFormat":"text", "preset":"group"});
        assert_eq!(scope("note", &spec).unwrap(), "note:group");
        spec["people"] = json!({"version":1,"roles":["reply_to","mention"],"maxScope":"thread"});
        assert_eq!(scope("note", &spec).unwrap(), "note:group:people-v1:thread:mention,reply_to");
        spec["people"]["roles"] = json!(["mention,reply_to"]);
        assert_eq!(scope("note", &spec), None);
        spec["people"]["roles"] = json!(["mention"]);
        let mut event = json!({"context":{"thread":{"id":"t1"}}, "people":{"version":1,"roles":[
            {"role":"mention","scope":"thread","actor":{"id":"p1","name":"Dee"}}
        ]}});
        let copy = |v: &Value| {
            let mut out = Map::new();
            copy_checked(v.as_object().unwrap(), &spec, &mut out).map(|_| out)
        };
        assert_eq!(copy(&event).unwrap()["people"], event["people"]);
        for (key,value) in [("role","membership"), ("scope","account"), ("personId","p1")] {
            let mut bad = event.clone();
            bad["people"]["roles"][0][key] = json!(value);
            assert!(copy(&bad).is_err());
        }
        event["people"]["roles"][0]["actor"]["avatar"] = json!("file:///tmp/x");
        assert!(copy(&event).is_err());
    }

    #[test]
    fn only_a_declared_and_matching_record_source_is_forwarded() {
        let src = "a".repeat(64);
        let thread = "b".repeat(64);
        let spec = json!({"recordFormat":"text","preset":"direct","recordIdentity":{"version":1,"scope":src}});
        assert_eq!(scope("msg", &spec).unwrap(), format!("msg:direct:identity-v1:{src}"));
        let mut event = json!({"context":{"thread":{"id":thread}}, "recordIdentity":{
            "version":1, "scope":src,"nativeId":"foo-2", "threadId":thread, "idScope":"thread", "revision":0
        }});
        let mut out = Map::new();
        assert!(copy_checked(event.as_object().unwrap(),&json!({"recordFormat":"text"}),&mut out).is_err());
        copy_checked(event.as_object().unwrap(), &spec, &mut out).unwrap();
        assert_eq!(out["recordIdentity"], event["recordIdentity"]);
        event["recordIdentity"]["scope"] = json!("c".repeat(64));
        assert!(copy_checked(event.as_object().unwrap(), &spec, &mut out).is_err());
        event.as_object_mut().unwrap().remove("recordIdentity");
        assert!(copy_checked(event.as_object().unwrap(), &spec, &mut out).is_err());
    }
}
