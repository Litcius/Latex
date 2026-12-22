use litcius_devserver::{serve, Config};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;

fn request(port: u16, head: &str, headers: &str, body: &str) -> String {
    let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
    // Sent at once, so an early refusal cannot reset the connection mid-write.
    let request = format!(
        "{head} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n{headers}Content-Length: {}\r\n\r\n{body}",
        body.len()
    );
    s.write_all(request.as_bytes()).unwrap();
    let mut out = String::new();
    s.read_to_string(&mut out).unwrap();
    out.to_ascii_lowercase()
}

#[tokio::test(flavor = "multi_thread")]
async fn token_cors_rpc_and_events() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    let config = Config {
        token: "s3cret".into(),
        origin: Some("http://localhost:1420".into()),
        static_dir: None,
        port: 0,
    };
    let options = litcius_core::CoreOptions {
        data_dir: data,
        os_trash: false,
        ..Default::default()
    };
    let (port, server) = serve(config, options).await.unwrap();
    tokio::spawn(server);
    let parent = dir.path().to_string_lossy().into_owned();
    tokio::task::spawn_blocking(move || {
        let auth = "X-Litcius-Token: s3cret\r\n";
        let r = request(port, "POST /rpc/projectRecent", "", "{}");
        assert!(r.starts_with("http/1.1 401"), "{r}");
        let r = request(
            port,
            "POST /rpc/projectRecent",
            "X-Litcius-Token: nope\r\n",
            "{}",
        );
        assert!(r.starts_with("http/1.1 401"), "{r}");
        let evil = format!("{auth}Origin: http://evil.example\r\n");
        assert!(request(port, "POST /rpc/projectRecent", &evil, "{}").starts_with("http/1.1 403"));
        let r = request(
            port,
            "OPTIONS /rpc/projectRecent",
            "Origin: http://localhost:1420\r\n",
            "",
        );
        assert!(
            r.contains("access-control-allow-origin: http://localhost:1420"),
            "{r}"
        );
        let r = request(port, "POST /rpc/nothing", auth, "{}");
        assert!(
            r.starts_with("http/1.1 404") && r.contains("\"code\":\"notfound\""),
            "{r}"
        );

        let mut events = TcpStream::connect(("127.0.0.1", port)).unwrap();
        events
            .set_read_timeout(Some(std::time::Duration::from_secs(10)))
            .unwrap();
        write!(
            events,
            "GET /events?token=s3cret HTTP/1.1\r\nHost: x\r\n\r\n"
        )
        .unwrap();
        let mut lines = BufReader::new(events).lines();
        assert!(lines.next().unwrap().unwrap().contains("200"));

        let body = serde_json::json!({ "parent": parent, "name": "p", "template": "blank" });
        let r = request(port, "POST /rpc/projectCreate", auth, &body.to_string());
        assert!(
            r.starts_with("http/1.1 200") && r.contains("\"rootcandidates\":[\"main.tex\"]"),
            "{r}"
        );
        std::fs::write(std::path::Path::new(&parent).join("p/new.tex"), "x").unwrap();
        let seen = lines
            .map_while(Result::ok)
            .any(|l| l.contains("event: fsChanged"));
        assert!(seen);
    })
    .await
    .unwrap();
}
