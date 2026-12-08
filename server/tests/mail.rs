//! The SES mailer, against a stand-in SES endpoint that records what the AWS SDK sends.

use std::sync::{Arc, Mutex};

use aws_config::{BehaviorVersion, Region};
use aws_sdk_sesv2::config::Credentials;
use axum::{extract::State, http::StatusCode, routing::post, Json, Router};
use brainlings_server::mail::{sign_in_bodies, Mailer, SUBJECT};
use serde_json::{json, Value};

type Seen = Arc<Mutex<Vec<Value>>>;

/// Starts a stand-in SES on a free port; it answers `status` to every send.
async fn fake_ses(status: StatusCode) -> (String, Seen) {
    let seen: Seen = Arc::default();
    let app = Router::new()
        .route(
            "/v2/email/outbound-emails",
            post(|State((seen, status)): State<(Seen, StatusCode)>, Json(body): Json<Value>| async move {
                seen.lock().unwrap().push(body);
                if status.is_success() {
                    (status, [("x-amzn-RequestId", "req-1")], Json(json!({ "MessageId": "m-1" })))
                } else {
                    // Like the real refusal (#127): AWS's message names the recipient.
                    (
                        status,
                        [("x-amzn-RequestId", "req-42")],
                        Json(json!({
                            "__type": "MessageRejected",
                            "message": "Email address is not verified. The following identities failed the check in region US-WEST-2: parent@example.com"
                        })),
                    )
                }
            }),
        )
        .with_state((seen.clone(), status));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (url, seen)
}

fn config(endpoint: &str) -> aws_config::SdkConfig {
    aws_config::SdkConfig::builder()
        .behavior_version(BehaviorVersion::latest())
        .region(Region::new("us-west-2"))
        .endpoint_url(endpoint)
        .credentials_provider(aws_sdk_sesv2::config::SharedCredentialsProvider::new(
            Credentials::new("test", "test", None, None, "test"),
        ))
        .build()
}

#[tokio::test]
async fn sends_the_sign_in_link_through_ses() {
    let (url, seen) = fake_ses(StatusCode::OK).await;
    let from = "Brainlings <hello@brainlings.davidjbarnes.com>";
    let mailer = Mailer::ses(&config(&url), from);
    let link = "https://brainlings.davidjbarnes.com/sign-in?token=abc";
    mailer
        .send_sign_in("parent@example.com", link)
        .await
        .unwrap();
    assert_eq!(
        mailer.last_link("parent@example.com"),
        None,
        "real mail isn't kept"
    );
    let sent = seen.lock().unwrap().pop().unwrap();
    assert_eq!(sent["FromEmailAddress"], from);
    assert_eq!(
        sent["Destination"]["ToAddresses"],
        json!(["parent@example.com"])
    );
    let simple = &sent["Content"]["Simple"];
    assert_eq!(simple["Subject"]["Data"], SUBJECT);
    let (text, html) = sign_in_bodies(link);
    assert_eq!(simple["Body"]["Text"]["Data"], json!(text));
    assert_eq!(simple["Body"]["Html"]["Data"], json!(html));
    assert!(text.contains(link) && html.contains(&format!("href=\"{link}\"")));
}

#[tokio::test]
async fn reports_ses_failures() {
    let (url, _) = fake_ses(StatusCode::BAD_REQUEST).await;
    let mailer = Mailer::ses(&config(&url), "hello@brainlings.davidjbarnes.com");
    let err = mailer
        .send_sign_in("parent@example.com", "https://x/sign-in?token=t")
        .await
        .unwrap_err();
    // Only AWS's error code and request id: never its message, which names the recipient (#127).
    assert!(!err.contains("parent@example.com"), "{err}");
    assert_eq!(
        err,
        "SES refused the send (MessageRejected, request req-42)"
    );
}

#[tokio::test]
async fn a_sign_in_email_that_cant_go_out_says_so() {
    use brainlings_server::{connect, routes::router, AppState};
    use tower::ServiceExt;
    let (url, _) = fake_ses(StatusCode::BAD_REQUEST).await;
    let db = connect(&std::env::var("DATABASE_URL").expect("DATABASE_URL"))
        .await
        .unwrap();
    let app = router(
        AppState {
            db,
            mailer: Mailer::ses(&config(&url), "hello@brainlings.davidjbarnes.com"),
            public_url: "http://localhost:8080".into(),
        },
        std::path::Path::new("/nonexistent"),
    );
    let req = axum::http::Request::post("/api/auth/request")
        .header("content-type", "application/json")
        .body(axum::body::Body::from(
            json!({ "email": "parent@example.com" }).to_string(),
        ))
        .unwrap();
    // Not a 500 ("can't reach Brainlings"): the email couldn't be sent, try again later (#127).
    assert_eq!(
        app.oneshot(req).await.unwrap().status(),
        StatusCode::SERVICE_UNAVAILABLE
    );
}
