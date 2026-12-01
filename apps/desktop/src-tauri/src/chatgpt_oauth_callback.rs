use super::{Error, FAILED, REGISTRATION};
use http_body_util::Full;
use hyper::{
    body::{Bytes, Incoming},
    header::HOST,
    server::conn::http1,
    service::service_fn,
    Method, Request, Response, StatusCode,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use reqwest::Url;
use std::{
    collections::HashMap,
    convert::Infallible,
    future::poll_fn,
    sync::{Arc, Mutex},
    task::Poll,
    time::Duration,
};
use subtle::ConstantTimeEq;
use tokio::{
    net::{TcpListener, TcpStream},
    task::JoinSet,
    time::timeout,
};

pub(super) const CALLBACK: &str = "/auth/callback";

pub(super) struct Callback {
    pub(super) code: String,
    pub(super) client_id: String,
}

// Requests without the pending state cannot complete or cancel this attempt.
pub(super) fn callback_query(
    url: &Url,
    state: &str,
    client_id: &str,
) -> Option<Result<Callback, Error>> {
    let mut values = HashMap::new();
    for (key, value) in url.query_pairs() {
        if values.insert(key, value).is_some() {
            return None;
        }
    }
    if !bool::from(values.get("state")?.as_bytes().ct_eq(state.as_bytes())) {
        return None;
    }
    if let Some(error) = values.get("error") {
        return Some(Err(if error == "access_denied" {
            "authorization_cancelled"
        } else {
            FAILED
        }));
    }
    let returned = values.get("client_id").map(|value| value.as_ref());
    let issued = match (client_id == REGISTRATION, returned) {
        (true, Some(value))
            if value != REGISTRATION
                && !value.is_empty()
                && value.len() <= 256
                && value.bytes().all(|byte| byte.is_ascii_graphic()) =>
        {
            value
        }
        (false, None) => client_id,
        (false, Some(value)) if value == client_id => value,
        _ => return Some(Err("authorization_account_mismatch")),
    };
    Some(
        values
            .get("code")
            .filter(|code| !code.is_empty() && code.len() <= 4096)
            .map(|code| Callback {
                code: code.to_string(),
                client_id: issued.to_owned(),
            })
            .ok_or(FAILED),
    )
}

pub(super) async fn receive_callback(
    listener: TcpListener,
    authority: String,
    state: String,
    client_id: String,
) -> Result<Callback, Error> {
    enum Ready {
        Callback(Result<Callback, Error>),
        Socket(TcpStream),
    }
    let authority = Arc::new(authority);
    let state = Arc::new(state);
    let client_id = Arc::new(client_id);
    let mut connections = JoinSet::new();
    loop {
        let next = poll_fn(|context| {
            while let Poll::Ready(Some(result)) = connections.poll_join_next(context) {
                if let Ok(Some(callback)) = result {
                    return Poll::Ready(Ok(Ready::Callback(callback)));
                }
            }
            if connections.len() < 16 {
                listener.poll_accept(context).map(|result| {
                    result
                        .map(|(socket, _)| Ready::Socket(socket))
                        .map_err(|_| FAILED)
                })
            } else {
                Poll::Pending
            }
        })
        .await?;
        match next {
            Ready::Callback(callback) => return callback,
            Ready::Socket(socket) => {
                connections.spawn(callback_connection(
                    socket,
                    authority.clone(),
                    state.clone(),
                    client_id.clone(),
                ));
            }
        }
    }
}

async fn callback_connection(
    socket: TcpStream,
    authority: Arc<String>,
    state: Arc<String>,
    client_id: Arc<String>,
) -> Option<Result<Callback, Error>> {
    let captured = Arc::new(Mutex::new(None));
    let output = captured.clone();
    let service = service_fn(move |request: Request<Incoming>| {
        let parsed = (request.method() == Method::GET
            && request.uri().path() == CALLBACK
            && request.headers().get_all(HOST).iter().count() == 1
            && request
                .headers()
                .get(HOST)
                .is_some_and(|host| host.as_bytes() == authority.as_bytes()))
        .then(|| Url::parse(&format!("http://{authority}{}", request.uri())).ok())
        .flatten()
        .and_then(|url| callback_query(&url, &state, &client_id));
        let (status, message) = match parsed {
            Some(result) => {
                let accepted = result.is_ok();
                if let Ok(mut slot) = captured.lock() {
                    *slot = Some(result);
                }
                if accepted {
                    (
                        StatusCode::OK,
                        "请返回 Yonder 完成连接。 Return to Yonder to finish connecting.",
                    )
                } else {
                    (
                        StatusCode::BAD_REQUEST,
                        "连接未完成。 Return to Yonder to try again.",
                    )
                }
            }
            None => (StatusCode::BAD_REQUEST, "Invalid callback."),
        };
        async move {
            Ok::<_, Infallible>(
                Response::builder()
                    .status(status)
                    .header("Content-Type", "text/plain; charset=utf-8")
                    .header("Cache-Control", "no-store")
                    .header("Referrer-Policy", "no-referrer")
                    .body(Full::new(Bytes::from_static(message.as_bytes())))
                    .expect("fixed callback headers"),
            )
        }
    });
    let connection = http1::Builder::new()
        .keep_alive(false)
        .timer(TokioTimer::new())
        .header_read_timeout(Duration::from_secs(4))
        .serve_connection(TokioIo::new(socket), service);
    let _ = timeout(Duration::from_secs(5), connection).await;
    let result = output.lock().ok()?.take();
    result
}
