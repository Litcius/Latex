//! Child processes with cancellation, timeout and whole-tree termination.
use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum End {
    Exited(bool),
    Cancelled,
    TimedOut,
}

pub struct Outcome {
    pub end: End,
    pub output: String,
}

const MAX_OUTPUT: usize = 2 << 20;
/// `CREATE_NO_WINDOW`: no console flashes up from the desktop application.
#[cfg(windows)]
const NO_WINDOW: u32 = 0x0800_0000;

fn kill_tree(child: &mut std::process::Child) {
    #[cfg(unix)]
    // SAFETY: killpg only sends a signal; the group id is our own child's.
    unsafe {
        libc::killpg(child.id() as libc::pid_t, libc::SIGKILL);
    }
    #[cfg(windows)]
    {
        let mut taskkill = Command::new("taskkill");
        std::os::windows::process::CommandExt::creation_flags(&mut taskkill, NO_WINDOW);
        let _ = taskkill
            .args(["/T", "/F", "/PID", &child.id().to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill();
}

pub fn run(
    mut command: Command,
    timeout: Duration,
    cancel: &AtomicBool,
    on_chunk: &dyn Fn(&str),
) -> std::io::Result<Outcome> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, NO_WINDOW);
    let mut child = command.spawn()?;
    let (tx, rx) = mpsc::channel::<Vec<u8>>();
    let pipes: [Option<Box<dyn Read + Send>>; 2] = [
        child
            .stdout
            .take()
            .map(|p| Box::new(p) as Box<dyn Read + Send>),
        child
            .stderr
            .take()
            .map(|p| Box::new(p) as Box<dyn Read + Send>),
    ];
    for mut pipe in pipes.into_iter().flatten() {
        let tx = tx.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            while let Ok(n) = pipe.read(&mut buf) {
                if n == 0 || tx.send(buf[..n].to_vec()).is_err() {
                    break;
                }
            }
        });
    }
    drop(tx);

    let started = Instant::now();
    let mut output = String::new();
    let mut take = |bytes: Vec<u8>| {
        let chunk = String::from_utf8_lossy(&bytes);
        on_chunk(&chunk);
        output.push_str(&chunk);
        if output.len() > MAX_OUTPUT {
            let mut cut = output.len() - MAX_OUTPUT / 2;
            while !output.is_char_boundary(cut) {
                cut += 1;
            }
            output.drain(..cut);
        }
    };
    let end = loop {
        match rx.recv_timeout(Duration::from_millis(20)) {
            Ok(bytes) => take(bytes),
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                std::thread::sleep(Duration::from_millis(5))
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
        if cancel.load(Ordering::SeqCst) {
            kill_tree(&mut child);
            break End::Cancelled;
        }
        if started.elapsed() >= timeout {
            kill_tree(&mut child);
            break End::TimedOut;
        }
        if let Some(status) = child.try_wait()? {
            // Reap stragglers left in the group. Windows cannot find the tree
            // of a process that has already exited.
            if cfg!(unix) {
                kill_tree(&mut child);
            }
            break End::Exited(status.success());
        }
    };
    let _ = child.wait();
    // Bounded drain: an escaped grandchild must not hang the build.
    while let Ok(bytes) = rx.recv_timeout(Duration::from_millis(300)) {
        take(bytes);
    }
    Ok(Outcome { end, output })
}
