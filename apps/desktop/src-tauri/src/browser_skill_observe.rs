use super::super::{clipped, Bsk, Observation, Session};
use super::{guard_same_page, Tab};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::AppHandle;

fn page_snapshot(
    cli: &Bsk,
    session: &Session,
    tab: &Tab,
    cancel: &AtomicBool,
    deadline: Instant,
    scoped: bool,
) -> Result<(Observation, Value), String> {
    let (observation, reply) = synchronize(cli, session, tab, cancel, deadline)?;
    if scoped && reply["kind"] != "unchanged" {
        // A changed VOM may assign the same printed ref to a different element.
        return Err("permission_denied".into());
    }
    let tab_id = tab.id.to_string();
    if reply["observation"]["text"].is_string() {
        return Ok((observation, reply["observation"].clone()));
    }
    // Upstream deltas omit the baseline text. A supplemental snapshot retains current refs;
    // it never replaces the cooperation context or its strict observation ID.
    if !matches!(reply["kind"].as_str(), Some("delta" | "unchanged")) {
        return Err("operation_failed".into());
    }
    let supplement = cli.json(
        &[
            "snapshot",
            "--session",
            &session.upstream,
            "--tab-id",
            &tab_id,
            "--context",
            &observation.context,
            "--max-tokens",
            "1600",
        ],
        Duration::from_secs(12).min(deadline.saturating_duration_since(Instant::now())),
        Some(cancel),
    )?;
    if supplement["tab_id"] != tab.id {
        return Err("permission_denied".into());
    }
    Ok((observation, supplement))
}

pub(super) fn synchronize(
    cli: &Bsk,
    session: &Session,
    tab: &Tab,
    cancel: &AtomicBool,
    deadline: Instant,
) -> Result<(Observation, Value), String> {
    let tab_id = tab.id.to_string();
    let reply = cli.json(
        &[
            "cooperate",
            "sync",
            "--session",
            &session.upstream,
            "--tab-id",
            &tab_id,
            "--max-tokens",
            "1600",
        ],
        Duration::from_secs(12).min(deadline.saturating_duration_since(Instant::now())),
        Some(cancel),
    )?;
    if reply["tab_id"] != tab.id {
        return Err("permission_denied".into());
    }
    let context = reply["context_id"]
        .as_str()
        .filter(|token| !token.is_empty() && token.len() <= 256)
        .ok_or("permission_denied")?;
    let observation = Observation {
        tab: tab.id,
        url: tab.url.clone(),
        context: context.into(),
        id: reply["observation_id"]
            .as_str()
            .filter(|token| !token.is_empty() && token.len() <= 256)
            .map(str::to_owned),
    };
    Ok((observation, reply))
}

pub(super) fn observe(
    app: &AppHandle,
    cli: &Bsk,
    session: &mut Session,
    tab: &Tab,
    args: &Value,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    let reference = match &args["ref"] {
        Value::Null => None,
        Value::String(ref_id)
            if session.refs.contains_key(ref_id)
                && session.observation.as_ref().is_some_and(|observation| {
                    observation.tab == tab.id && observation.url == tab.url
                }) =>
        {
            Some(ref_id.as_str())
        }
        _ => return Err("permission_denied".into()),
    };
    let mode = args["mode"].as_str().unwrap_or("text");
    if !matches!(mode, "text" | "snapshot") {
        return Err("permission_denied".into());
    }
    session.forget_observation();
    let (context, response) = page_snapshot(
        cli,
        session,
        tab,
        cancel,
        Instant::now() + Duration::from_secs(15),
        reference.is_some(),
    )?;
    guard_same_page(app, cli, session, tab, cancel)?;
    let shown = response["text"].as_str().ok_or("operation_failed")?;
    let shown = match reference {
        Some(ref_id) => subtree(shown, ref_id).ok_or("permission_denied")?,
        None => shown,
    };
    let rows = elements(shown);
    let text = readable(&rows);
    let mut result = json!({"kind":"browser_observe","text":text,"truncated":response["truncated"] == true || rows.len() == 400});
    if mode == "snapshot" {
        session.refs = rows
            .iter()
            .filter_map(|row| Some((row.reference.clone()?, row.role.clone())))
            .collect();
        session.observation = Some(context);
        result["elements"] = json!(rows
            .iter()
            .filter_map(|row| {
                Some(json!({"ref":row.reference.as_ref()?,"role":row.role,"name":row.name}))
            })
            .collect::<Vec<_>>());
        if reference.is_none() {
            super::listing::supplement(app, cli, session, tab, cancel, &mut result)?;
        }
    }
    Ok(result)
}

pub(super) fn wait(
    app: &AppHandle,
    cli: &Bsk,
    session: &mut Session,
    tab: &Tab,
    args: &Value,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    let text = args["text"].as_str();
    if text.is_some_and(|text| text.is_empty() || text.len() > 500) {
        return Err("permission_denied".into());
    }
    let duration = args["timeoutMs"].as_u64().unwrap_or(10_000);
    if !(1..=30_000).contains(&duration) {
        return Err("permission_denied".into());
    }
    let until = Instant::now() + Duration::from_millis(duration);
    session.forget_observation();
    while Instant::now() < until && !cancel.load(Ordering::SeqCst) {
        let snapshot = page_snapshot(cli, session, tab, cancel, until, false);
        if Instant::now() >= until {
            break;
        }
        let (_, response) = snapshot?;
        guard_same_page(app, cli, session, tab, cancel)?;
        if Instant::now() >= until {
            break;
        }
        let shown = response["text"].as_str().unwrap_or("");
        if !shown.trim().is_empty()
            && text.is_none_or(|target| readable(&elements(shown)).contains(target))
        {
            return Ok(json!({"kind":"browser_wait","matched":true}));
        }
        std::thread::sleep(
            Duration::from_millis(350).min(until.saturating_duration_since(Instant::now())),
        );
    }
    if cancel.load(Ordering::SeqCst) {
        return Err("cancelled".into());
    }
    Ok(json!({"kind":"browser_wait","matched":false}))
}

struct Element {
    reference: Option<String>,
    role: String,
    name: String,
}

pub(super) fn reference(value: &str) -> bool {
    value.strip_prefix('e').is_some_and(|digits| {
        !digits.is_empty()
            && digits.len() < 12
            && digits.bytes().all(|digit| digit.is_ascii_digit())
    })
}

fn readable(rows: &[Element]) -> String {
    let mut text = rows
        .iter()
        .map(|row| row.name.as_str())
        .filter(|name| !name.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    text.truncate(text.floor_char_boundary(text.len().min(65_536)));
    text
}

fn subtree<'a>(text: &'a str, reference: &str) -> Option<&'a str> {
    let mut start = 0;
    let mut depth = None;
    let mut offset = 0;
    for line in text.split_inclusive('\n') {
        let entry = line.trim_start();
        let indent = line.len() - entry.len();
        if let Some(depth) = depth {
            if !entry.trim().is_empty() && indent <= depth {
                return Some(&text[start..offset]);
            }
        } else if entry
            .strip_prefix('@')
            .and_then(|value| value.split_once(' '))
            .is_some_and(|(ref_id, _)| ref_id == reference)
        {
            start = offset;
            depth = Some(indent);
        }
        offset += line.len();
    }
    depth.map(|_| &text[start..])
}

fn elements(text: &str) -> Vec<Element> {
    let mut iframe_depth = None;
    text.lines()
        .filter_map(|line| {
            let entry = line.trim_start().trim_start_matches('-').trim_start();
            let indent = line.len() - line.trim_start().len();
            if iframe_depth.is_some_and(|depth| indent > depth) {
                return None;
            }
            iframe_depth = None;
            let (target, rest) = if let Some((target, rest)) = entry
                .strip_prefix('@')
                .and_then(|entry| entry.split_once(' '))
            {
                if !reference(target) {
                    return None;
                }
                (Some(target.to_owned()), rest)
            } else {
                (None, entry)
            };
            let rest = rest.trim_start();
            let (role, label) = rest.split_once(' ').unwrap_or((rest, ""));
            let role = role.to_ascii_lowercase();
            if role == "iframe" {
                iframe_depth = Some(indent);
                return None;
            }
            if !matches!(
                role.as_str(),
                "button"
                    | "link"
                    | "searchbox"
                    | "combobox"
                    | "checkbox"
                    | "radio"
                    | "heading"
                    | "paragraph"
                    | "text"
                    | "statictext"
                    | "status"
            ) {
                return None;
            }
            let mut labels =
                serde_json::Deserializer::from_str(label.trim_start()).into_iter::<String>();
            let name = labels.next()?.ok()?;
            let lower = name.to_lowercase();
            if [
                "password",
                "passcode",
                "captcha",
                "one-time code",
                "card number",
                "验证码",
                "密码",
                "支付密码",
            ]
            .iter()
            .any(|word| lower.contains(word))
            {
                return None;
            }
            Some(Element {
                reference: target,
                role,
                name: clipped(&name, 500),
            })
        })
        .take(400)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_pinned_vom_labels_without_values_or_sensitive_controls() {
        let rows = elements(
            r#"
            @vom 1
            @view 1280x720
            L1 page
              RootWebArea "Example page"
                heading "Yonder fixture"
                  StaticText "Ordinary page text"
                @e1 button "Test \"visible\" action"
                @e2 searchbox "Search" ="typed string not exported"
                @e3 textbox "Password" ="not exported"
                @e4 button "Enter verification password"
                status "#,
        );
        let text = readable(&rows);
        assert!(text.contains("Ordinary page text"));
        assert!(text.contains("Test \"visible\" action"));
        assert!(!text.contains("not exported"));
        assert!(!text.to_lowercase().contains("password"));
        assert_eq!(
            rows.iter()
                .filter_map(|row| row.reference.as_deref())
                .collect::<Vec<_>>(),
            ["e1", "e2"]
        );
    }

    #[test]
    fn scoped_vom_excludes_sibling_and_nested_frame_content() {
        let page = concat!(
            "L1 page\n",
            "  @e1 button \"Target\"\n",
            "    StaticText \"Visible target content\"\n",
            "    iframe\n",
            "      @e3 button \"Nested frame content\"\n",
            "  @e2 button \"Sibling content\"\n",
        );
        let scoped = subtree(page, "e1").expect("observed ref");
        assert_eq!(
            readable(&elements(scoped)),
            "Target\nVisible target content"
        );
        assert!(subtree(page, "e10").is_none());
    }
}
