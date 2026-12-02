//! Sending sign-in emails. Locally and in tests the link is recorded instead of emailed; the
//! production sender (Amazon SES) arrives with the AWS ticket (#106).

use std::sync::{Arc, Mutex};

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
}

impl Mailer {
    /// A capturing mailer with an empty outbox.
    #[must_use]
    pub fn capture() -> Self {
        Mailer::Capture(Arc::new(Mutex::new(Vec::new())))
    }

    /// Picks the mailer from the `MAILER` setting (`log` or `capture`).
    ///
    /// # Errors
    /// A message for an unknown mailer.
    pub fn from_setting(setting: &str) -> Result<Self, String> {
        match setting {
            "log" => Ok(Mailer::Log),
            "capture" => Ok(Mailer::capture()),
            other => Err(format!("unknown MAILER {other} (use log or capture)")),
        }
    }

    /// Sends a sign-in link.
    ///
    /// # Errors
    /// A message when sending fails.
    pub fn send_sign_in(&self, to: &str, link: &str) -> Result<(), String> {
        match self {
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
            Mailer::Log => None,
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
