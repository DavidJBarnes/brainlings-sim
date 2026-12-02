//! Settings, read from the environment.

use std::path::PathBuf;

/// Everything the server needs to start.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    /// Postgres connection string (`DATABASE_URL`, required).
    pub database_url: String,
    /// Port to listen on (`PORT`, default 8080).
    pub port: u16,
    /// Directory with the built web app (`WEB_DIR`, default `web/dist`).
    pub web_dir: PathBuf,
    /// Public address of the site, used in sign-in links (`PUBLIC_URL`, default
    /// `http://localhost:8080`). The only place the domain lives, so moving domains is one change.
    pub public_url: String,
    /// How sign-in emails are sent (`MAILER`: `log` by default, `capture` for tests, `ses` in
    /// production).
    pub mailer: String,
    /// The From address for sign-in emails (`MAIL_FROM`; needed with `MAILER=ses`).
    pub mail_from: Option<String>,
}

impl Config {
    /// Reads the settings through `get` (the process environment in production).
    ///
    /// # Errors
    /// Returns a message naming the setting that is missing or invalid.
    pub fn from_env(get: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        let database_url = get("DATABASE_URL").ok_or("DATABASE_URL is not set")?;
        let port = match get("PORT") {
            Some(p) => p
                .parse()
                .map_err(|_| format!("PORT is not a port number: {p}"))?,
            None => 8080,
        };
        Ok(Self {
            database_url,
            port,
            web_dir: PathBuf::from(get("WEB_DIR").unwrap_or_else(|| "web/dist".into())),
            public_url: get("PUBLIC_URL").unwrap_or_else(|| "http://localhost:8080".into()),
            mailer: get("MAILER").unwrap_or_else(|| "log".into()),
            mail_from: get("MAIL_FROM"),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn env(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| ((*k).into(), (*v).into()))
            .collect();
        move |k| map.get(k).cloned()
    }

    #[test]
    fn reads_settings_with_defaults() {
        let c = Config::from_env(env(&[("DATABASE_URL", "postgres://x")])).unwrap();
        assert_eq!(c.port, 8080);
        assert_eq!(c.web_dir, PathBuf::from("web/dist"));
        assert_eq!(c.public_url, "http://localhost:8080");
        assert_eq!((c.mailer.as_str(), c.mail_from.as_deref()), ("log", None));
        let c = Config::from_env(env(&[
            ("DATABASE_URL", "postgres://x"),
            ("PORT", "9000"),
            ("WEB_DIR", "/app/web"),
            ("PUBLIC_URL", "https://brainlings.davidjbarnes.com"),
        ]))
        .unwrap();
        assert_eq!(
            (c.port, c.web_dir, c.public_url.as_str()),
            (
                9000,
                PathBuf::from("/app/web"),
                "https://brainlings.davidjbarnes.com"
            )
        );
    }

    #[test]
    fn rejects_missing_or_bad_settings() {
        assert!(Config::from_env(env(&[]))
            .unwrap_err()
            .contains("DATABASE_URL"));
        assert!(
            Config::from_env(env(&[("DATABASE_URL", "x"), ("PORT", "lots")]))
                .unwrap_err()
                .contains("PORT")
        );
    }
}
