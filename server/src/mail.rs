//! Sending sign-in emails: Amazon SES in production; locally and in tests the link is recorded
//! instead of emailed.

use aws_sdk_sesv2::error::ProvideErrorMetadata;
use aws_sdk_sesv2::operation::RequestId;
use std::sync::{Arc, Mutex};

use aws_sdk_sesv2::types::{Body, Content, Destination, EmailContent, Message};

/// A sent sign-in email: who it went to and the link in it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SentLink {
    /// The parent's email.
    pub to: String,
    /// The sign-in link.
    pub link: String,
}

/// How sign-in emails are sent.
#[derive(Clone, Debug)]
pub enum Mailer {
    /// Writes the link to the server log (local development only: logs must not hold links in
    /// production).
    Log,
    /// Keeps sent links in memory, for tests (and the dev-only `/api/dev/mail` endpoint).
    Capture(Arc<Mutex<Vec<SentLink>>>),
    /// Sends real email through Amazon SES (credentials from the instance role).
    Ses {
        /// The SES client.
        client: aws_sdk_sesv2::Client,
        /// The From address, e.g. `Brainlings <hello@brainlings.davidjbarnes.com>`.
        from: String,
    },
}

/// The subject of a sign-in email.
pub const SUBJECT: &str = "Your Brainlings sign-in link";

/// The plain-text and HTML bodies of a sign-in email.
#[must_use]
pub fn sign_in_bodies(link: &str) -> (String, String) {
    let text = format!(
        "Hi!\n\nTap this link to sign this device in to Brainlings:\n\n{link}\n\n\
         The link works once and expires in 15 minutes. If you didn't ask for it, you can ignore \
         this email.\n"
    );
    let html = format!(
        "<p>Hi!</p><p>Tap the button to sign this device in to Brainlings:</p>\
         <p><a href=\"{link}\" style=\"display:inline-block;padding:12px 20px;border-radius:12px;\
         background:#0ea5e9;color:#fff;font-weight:bold;text-decoration:none\">Sign in to Brainlings</a></p>\
         <p>Or open this link: {link}</p>\
         <p>The link works once and expires in 15 minutes. If you didn't ask for it, you can ignore \
         this email.</p>"
    );
    (text, html)
}

impl Mailer {
    /// A capturing mailer with an empty outbox.
    #[must_use]
    pub fn capture() -> Self {
        Mailer::Capture(Arc::new(Mutex::new(Vec::new())))
    }

    /// An SES mailer using `config` (from the environment in production; pointed at a stand-in
    /// SES in tests).
    #[must_use]
    pub fn ses(config: &aws_config::SdkConfig, from: &str) -> Self {
        Mailer::Ses {
            client: aws_sdk_sesv2::Client::new(config),
            from: from.into(),
        }
    }

    /// Picks the mailer from the `MAILER` setting (`log`, `capture` or `ses`, which sends from
    /// `mail_from` with AWS settings from the environment).
    ///
    /// # Errors
    /// A message for an unknown mailer, or `ses` without a From address.
    pub async fn from_setting(setting: &str, mail_from: Option<&str>) -> Result<Self, String> {
        match setting {
            "log" => Ok(Mailer::Log),
            "capture" => Ok(Mailer::capture()),
            "ses" => {
                let from = mail_from.ok_or("MAILER=ses needs MAIL_FROM")?;
                let config = aws_config::load_from_env().await;
                Ok(Mailer::ses(&config, from))
            }
            other => Err(format!("unknown MAILER {other} (use log, capture or ses)")),
        }
    }

    /// Sends a sign-in link.
    ///
    /// # Errors
    /// A message when sending fails: only the service's error code and request id, never its
    /// message text, which can name the recipient (#127). Safe to log.
    pub async fn send_sign_in(&self, to: &str, link: &str) -> Result<(), String> {
        match self {
            Mailer::Ses { client, from } => send_ses(client, from, to, link).await?,
            Mailer::Log => {
                tracing::info!(to, link, "sign-in link (development mailer)");
            }
            // A poisoned lock still holds a usable outbox.
            Mailer::Capture(outbox) => outbox
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .push(SentLink {
                    to: to.into(),
                    link: link.into(),
                }),
        }
        Ok(())
    }

    /// The last link captured for `to`, for tests and the dev mail endpoint.
    #[must_use]
    pub fn last_link(&self, to: &str) -> Option<String> {
        match self {
            Mailer::Log | Mailer::Ses { .. } => None,
            Mailer::Capture(outbox) => outbox
                .lock()
                .ok()?
                .iter()
                .rev()
                .find(|s| s.to == to)
                .map(|s| s.link.clone()),
        }
    }
}

/// UTF-8 email content. Building only fails without data, which is always given here.
fn content(s: String) -> Content {
    Content::builder()
        .data(s)
        .charset("UTF-8")
        .build()
        .expect("content has data")
}

async fn send_ses(
    client: &aws_sdk_sesv2::Client,
    from: &str,
    to: &str,
    link: &str,
) -> Result<(), String> {
    let (text, html) = sign_in_bodies(link);
    let message = Message::builder()
        .subject(content(SUBJECT.into()))
        .body(
            Body::builder()
                .text(content(text))
                .html(content(html))
                .build(),
        )
        .build();
    client
        .send_email()
        .from_email_address(from)
        .destination(Destination::builder().to_addresses(to).build())
        .content(EmailContent::builder().simple(message).build())
        .send()
        .await
        .map_err(|e| {
            let code = e
                .as_service_error()
                .and_then(ProvideErrorMetadata::code)
                .unwrap_or("no answer");
            let request = e.request_id().unwrap_or("none");
            format!("SES refused the send ({code}, request {request})")
        })?;
    Ok(())
}
