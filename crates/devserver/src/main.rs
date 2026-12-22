use litcius_devserver::{serve, Config};

const USAGE: &str = "usage: litcius-devserver [--port N] [--token T] [--origin URL] \
[--static DIR] [--data-dir DIR]\nThe token may also come from LITCIUS_TOKEN.";

fn parse() -> Result<(Config, litcius_core::CoreOptions), String> {
    let mut config = Config {
        token: std::env::var("LITCIUS_TOKEN").unwrap_or_default(),
        origin: None,
        static_dir: None,
        port: 0,
    };
    let mut options = litcius_core::CoreOptions::default();
    let mut args = std::env::args().skip(1);
    while let Some(flag) = args.next() {
        let mut value = || args.next().ok_or(format!("{flag} needs a value"));
        match flag.as_str() {
            "--port" => config.port = value()?.parse().map_err(|_| "invalid port")?,
            "--token" => config.token = value()?,
            "--origin" => config.origin = Some(value()?.trim_end_matches('/').to_string()),
            "--static" => config.static_dir = Some(value()?.into()),
            "--data-dir" => options.data_dir = value()?.into(),
            _ => return Err(format!("unknown argument {flag}")),
        }
    }
    if config.token.is_empty() {
        return Err("a token is required".into());
    }
    Ok((config, options))
}

#[tokio::main]
async fn main() {
    let (config, options) = parse().unwrap_or_else(|e| {
        eprintln!("{e}\n{USAGE}");
        std::process::exit(2);
    });
    match serve(config, options).await {
        Ok((port, server)) => {
            println!("litcius-devserver ready on http://127.0.0.1:{port}");
            if let Err(e) = server.await {
                eprintln!("server error: {e}");
                std::process::exit(1);
            }
        }
        Err(e) => {
            eprintln!("cannot listen: {e}");
            std::process::exit(1);
        }
    }
}
