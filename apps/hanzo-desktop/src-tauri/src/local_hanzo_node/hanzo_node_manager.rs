use std::path::PathBuf;

// Ollama has been fully retired. Chat is served by the native hanzo-engine on
// :36900 and embeddings by the native engine on :36901. The desktop must never
// spawn, kill, or otherwise manage an `ollama` process. The ollama_api /
// ollama_process_handler modules are intentionally NOT imported here so no
// ollama lifecycle code can run during startup/shutdown/restart.
use super::process_handlers::hanzo_node_process_handler::HanzoNodeProcessHandler;
use super::process_handlers::process_handler::ProcessHandlerEvent;
use crate::local_hanzo_node::hanzo_node_options::HanzoNodeOptions;
use crate::models::embedding_model;
use anyhow::Result;
use futures_util::StreamExt;
use log::error;
use serde::{Deserialize, Serialize};
use tauri::path::BaseDirectory;
use tauri::AppHandle;
use tauri::Manager;
use tokio::sync::broadcast;
use tokio::sync::mpsc::channel;
use tokio::sync::Mutex;

#[derive(Serialize, Deserialize, Clone)]
pub enum HanzoNodeManagerEvent {
    StartingHanzoNode,
    HanzoNodeStarted,
    HanzoNodeStartError { error: String },

    StartingEngine,
    EngineStarted,
    EngineStartError { error: String },

    PullingModelStart { model: String },
    PullingModelProgress { model: String, progress: u32 },
    PullingModelDone { model: String },
    PullingModelError { model: String, error: String },

    CreatingModelStart { model: String },
    CreatingModelProgress { model: String, progress: u32 },
    CreatingModelDone { model: String },
    CreatingModelError { model: String, error: String },

    StoppingHanzoNode,
    HanzoNodeStopped,
    HanzoNodeStopError { error: String },

    StoppingEngine,
    EngineStopped,
    EngineStopError { error: String },
}

#[cfg(windows)]
fn hide_console(cmd: &mut std::process::Command) {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x0800_0000);
}

#[cfg(not(windows))]
fn hide_console(_cmd: &mut std::process::Command) {}

fn resolve_engine_bin() -> String {
    if let Ok(explicit) = std::env::var("HANZO_ENGINE_BIN") {
        if !explicit.is_empty() {
            return explicit;
        }
    }
    let ext = std::env::consts::EXE_SUFFIX;
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(format!("hanzo-server{ext}")));
            candidates.push(dir.join(format!("hanzo-engine{ext}")));
        }
    }
    if let Some(home) = dirs::home_dir() {
        candidates.push(home.join(".local").join("bin").join(format!("hanzo-server{ext}")));
        candidates.push(home.join(".local").join("bin").join(format!("hanzo-engine{ext}")));
        candidates.push(
            home.join("work")
                .join("hanzo")
                .join("engine")
                .join("target")
                .join("release")
                .join(format!("hanzo-server{ext}")),
        );
    }
    for c in candidates {
        if c.is_file() {
            return c.to_string_lossy().into_owned();
        }
    }
    format!("hanzo-server{ext}")
}

fn ollama_candidates() -> Vec<String> {
    let mut out = vec![format!("ollama{}", std::env::consts::EXE_SUFFIX)];
    #[cfg(windows)]
    if let Some(local) = dirs::data_local_dir() {
        let win_ollama = local.join("Programs").join("Ollama").join("ollama.exe");
        if win_ollama.is_file() {
            out.insert(0, win_ollama.to_string_lossy().into_owned());
        }
    }
    #[cfg(not(windows))]
    {
        out.push("/opt/homebrew/bin/ollama".to_string());
        out.push("/usr/local/bin/ollama".to_string());
    }
    out
}

pub struct HanzoNodeManager {
    hanzo_node_process: HanzoNodeProcessHandler,
    event_broadcaster: broadcast::Sender<HanzoNodeManagerEvent>,
    app_resource_dir: PathBuf,
    llm_models_path: PathBuf,
    /// Serializes concurrent spawn/kill operations without holding an outer RwLock
    /// write guard across 60s health-check loops (which previously froze read-only IPC).
    lifecycle_lock: Mutex<()>,
    /// Child handle for the daemon-managed inference engine (hanzo-engine /
    /// mistral.rs). `None` when no engine was spawned by us (e.g. one was
    /// already running and got reused).
    engine_child: Mutex<Option<std::process::Child>>,
    /// Child handle for the daemon-managed embedding engine (latest Zen, 1024-dim).
    embed_child: Mutex<Option<std::process::Child>>,
}

impl HanzoNodeManager {
    pub(crate) fn new(app: AppHandle, app_resource_dir: PathBuf, app_data_dir: PathBuf) -> Self {
        let (hanzo_node_sender, mut hanzo_node_receiver) = channel(100);
        let (event_broadcaster, _) = broadcast::channel(32);
        let llm_models_path = app
            .path()
            .resolve("llm-models", BaseDirectory::Resource)
            .unwrap_or_else(|_| app_resource_dir.join("llm-models"));

        let broadcaster_clone = event_broadcaster.clone();
        tauri::async_runtime::spawn(async move {
            while let Some(evt) = hanzo_node_receiver.recv().await {
                match evt {
                    ProcessHandlerEvent::Started => {
                        let _ = broadcaster_clone.send(HanzoNodeManagerEvent::HanzoNodeStarted);
                    }
                    ProcessHandlerEvent::Stopped => {
                        let _ = broadcaster_clone.send(HanzoNodeManagerEvent::HanzoNodeStopped);
                    }
                    ProcessHandlerEvent::Error(error) => {
                        let _ = broadcaster_clone
                            .send(HanzoNodeManagerEvent::HanzoNodeStartError { error });
                    }
                }
            }
        });

        // No OllamaProcessHandler is constructed: ollama is retired and the
        // desktop never starts or kills it.
        HanzoNodeManager {
            hanzo_node_process: HanzoNodeProcessHandler::new(
                app,
                hanzo_node_sender,
                app_resource_dir.clone(),
                app_data_dir,
            ),
            event_broadcaster,
            app_resource_dir,
            llm_models_path,
            lifecycle_lock: Mutex::new(()),
            engine_child: Mutex::new(None),
            embed_child: Mutex::new(None),
        }
    }

    pub async fn get_hanzo_node_options(&self) -> HanzoNodeOptions {
        let options = self.hanzo_node_process.get_options();
        options.clone()
    }

    pub async fn is_running(&self) -> bool {
        self.hanzo_node_process.is_running().await
    }

    /// True if the inference engine's OpenAI API is responding.
    async fn engine_up(models_url: &str) -> bool {
        reqwest::Client::new()
            .get(models_url)
            .timeout(std::time::Duration::from_secs(2))
            .send()
            .await
            .map(|r| r.status().is_success())
            .unwrap_or(false)
    }

    /// Spawn (or reuse) the daemon-managed inference engine — hanzo-engine
    /// (mistral.rs, CUDA on GPU). Returns the child if we started it, or `None`
    /// if an engine was already listening on the port (detect-and-reuse).
    async fn spawn_engine(&self) -> Result<Option<std::process::Child>, String> {
        let port = std::env::var("HANZO_ENGINE_PORT").unwrap_or_else(|_| "36900".to_string());
        let models_url = format!("http://127.0.0.1:{}/health", port);

        if Self::engine_up(&models_url).await {
            log::info!("hanzo-engine already listening on :{}, reusing it", port);
            return Ok(None);
        }

        let bin = resolve_engine_bin();
        let is_cli_engine = std::path::Path::new(&bin)
            .file_stem()
            .and_then(|s| s.to_str())
            .is_some_and(|s| s.eq_ignore_ascii_case("hanzo-engine"));
        let model =
            std::env::var("HANZO_ENGINE_MODEL").unwrap_or_else(|_| "Qwen/Qwen3-0.6B".to_string());
        // Chat model. Default to the zen chat GGUF (`zen-eco-4b-agent`). When a GGUF file is
        // configured the engine loads it with its EMBEDDED chat template — do NOT pass a
        // template override (`-c`/`-j`), which yields garbage. Set HANZO_ENGINE_GGUF_FILE=""
        // to fall back to the safetensors `run -m HANZO_ENGINE_MODEL` path (e.g. Qwen3-0.6B).
        let gguf_repo = std::env::var("HANZO_ENGINE_GGUF_REPO")
            .unwrap_or_else(|_| "zenlm/zen-eco-4b-agent-gguf".to_string());
        let gguf_file = std::env::var("HANZO_ENGINE_GGUF_FILE")
            .unwrap_or_else(|_| "zen-eco-4b-agent-q4_k_m.gguf".to_string());

        let mut cmd = std::process::Command::new(&bin);
        hide_console(&mut cmd);
        cmd.stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        if is_cli_engine {
            cmd.arg("serve");
        }
        cmd.arg("--port").arg(&port);
        if !gguf_file.is_empty() {
            log::info!(
                "starting hanzo-engine `{}` (gguf {}/{}) on :{}",
                bin, gguf_repo, gguf_file, port
            );
            cmd.arg("gguf").arg("-m").arg(&gguf_repo).arg("-f").arg(&gguf_file);
        } else {
            log::info!("starting hanzo-engine `{}` (model {}) on :{}", bin, model, port);
            if let Ok(tpl) = std::env::var("HANZO_ENGINE_CHAT_TEMPLATE") {
                if !tpl.is_empty() {
                    cmd.arg("-c").arg(tpl);
                }
            }
            cmd.arg("run").arg("-m").arg(&model);
        }

        match cmd.spawn() {
            Ok(child) => {
                log::info!(
                    "hanzo-engine spawned on :{} (loading model in background)",
                    port
                );
                Ok(Some(child))
            }
            Err(e) => {
                // Fallback: if hanzo-server is not installed, ensure local Ollama runtime
                // (:11434) is running if available on the system so local models work out of the box.
                if !Self::engine_up("http://127.0.0.1:11434/api/tags").await {
                    for candidate in ollama_candidates() {
                        let mut ocmd = std::process::Command::new(&candidate);
                        hide_console(&mut ocmd);
                        if let Ok(child) = ocmd
                            .arg("serve")
                            .stdin(std::process::Stdio::null())
                            .stdout(std::process::Stdio::null())
                            .stderr(std::process::Stdio::null())
                            .spawn()
                        {
                            log::info!("spawned local inference runtime `{}` on :11434", candidate);
                            return Ok(Some(child));
                        }
                    }
                } else {
                    log::info!("local inference runtime already listening on :11434, reusing it");
                    return Ok(None);
                }
                Err(format!("failed to spawn hanzo-engine ({}): {}", bin, e))
            }
        }
    }

    pub async fn spawn(&self) -> Result<(), String> {
        let _lifecycle = self.lifecycle_lock.lock().await;
        // Daemon-managed inference engine (hanzo-engine / mistral.rs on the GPU)
        // replaces Ollama. The node daemon owns the engine lifecycle; if one is
        // already listening on the engine port we detect and reuse it.
        self.emit_event(HanzoNodeManagerEvent::StartingEngine);
        match self.spawn_engine().await {
            Ok(child) => {
                *self.engine_child.lock().await = child;
                self.emit_event(HanzoNodeManagerEvent::EngineStarted);
            }
            Err(e) => {
                log::error!("failed to start hanzo-engine: {}", e);
                self.emit_event(HanzoNodeManagerEvent::EngineStartError { error: e.clone() });
                // Continue starting the node; chat is unavailable until the engine
                // is reachable, but the node and its API should still come up.
            }
        }

        // Daemon-managed embedding engine — its own instance, latest Zen
        // (Qwen-style, 1024-dim). Detect-and-reuse if one's already listening.
        {
            let eport = std::env::var("HANZO_EMBED_PORT").unwrap_or_else(|_| "36901".to_string());
            let emodels = format!("http://127.0.0.1:{}/health", eport);
            if Self::engine_up(&emodels).await {
                log::info!("embedding engine already on :{}, reusing it", eport);
            } else {
                let ebin = resolve_engine_bin();
                let is_cli_engine = std::path::Path::new(&ebin)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .is_some_and(|s| s.eq_ignore_ascii_case("hanzo-engine"));
                let emodel = std::env::var("HANZO_EMBED_MODEL")
                    .unwrap_or_else(|_| "zenlm/zen-embedding-0.6B".to_string());
                let earch = std::env::var("HANZO_EMBED_ARCH")
                    .unwrap_or_else(|_| "qwen3embedding".to_string());
                log::info!("starting embedding engine `{}` ({}) on :{}", ebin, emodel, eport);
                let mut ecmd = std::process::Command::new(&ebin);
                hide_console(&mut ecmd);
                ecmd.stdin(std::process::Stdio::null())
                    .stdout(std::process::Stdio::null())
                    .stderr(std::process::Stdio::null());
                if is_cli_engine {
                    ecmd.arg("serve");
                }
                match ecmd
                    .arg("--port")
                    .arg(&eport)
                    .arg("embedding")
                    .arg("-m")
                    .arg(&emodel)
                    .arg("-a")
                    .arg(&earch)
                    .spawn()
                {
                    Ok(c) => *self.embed_child.lock().await = Some(c),
                    Err(e) => log::error!("failed to spawn embedding engine ({}): {}", ebin, e),
                }
            }
        }

        self.emit_event(HanzoNodeManagerEvent::StartingHanzoNode);
        match self.hanzo_node_process.spawn().await {
            Ok(_) => {
                self.emit_event(HanzoNodeManagerEvent::HanzoNodeStarted);
            }
            Err(e) => {
                self.kill_inner().await;
                self.emit_event(HanzoNodeManagerEvent::HanzoNodeStartError {
                    error: e.clone(),
                });
                return Err(e);
            }
        }
        Ok(())
    }

    pub async fn kill(&self) {
        let _lifecycle = self.lifecycle_lock.lock().await;
        self.kill_inner().await;
    }

    async fn kill_inner(&self) {
        self.emit_event(HanzoNodeManagerEvent::StoppingHanzoNode);
        self.hanzo_node_process.kill().await;
        self.emit_event(HanzoNodeManagerEvent::HanzoNodeStopped);
        self.emit_event(HanzoNodeManagerEvent::StoppingEngine);
        // Stop the daemon-managed engine (only if we started it), killing the process tree.
        if let Some(mut child) = self.engine_child.lock().await.take() {
            let _ = kill_tree::tokio::kill_tree(child.id()).await;
            let _ = child.kill();
            let _ = child.wait();
        }
        if let Some(mut child) = self.embed_child.lock().await.take() {
            let _ = kill_tree::tokio::kill_tree(child.id()).await;
            let _ = child.kill();
            let _ = child.wait();
        }
        self.emit_event(HanzoNodeManagerEvent::EngineStopped);
    }

    pub async fn remove_storage(&self, preserve_keys: bool) -> Result<(), String> {
        self.hanzo_node_process
            .remove_storage(preserve_keys)
            .await
    }

    pub fn open_storage_location(&self) -> Result<(), String> {
        self.hanzo_node_process.open_storage_location()
    }

    pub fn open_storage_location_with_path(&self, relative_path: &str) -> Result<(), String> {
        self.hanzo_node_process
            .open_storage_location_with_path(relative_path)
    }

    pub fn open_chat_folder(
        &self,
        storage_location: &str,
        chat_folder_name: &str,
    ) -> Result<(), String> {
        self.hanzo_node_process
            .open_chat_folder(storage_location, chat_folder_name)
    }

    pub async fn set_default_hanzo_node_options(&mut self) -> HanzoNodeOptions {
        self.hanzo_node_process.set_default_options()
    }

    pub async fn set_hanzo_node_options(
        &mut self,
        options: HanzoNodeOptions,
    ) -> HanzoNodeOptions {
        self.hanzo_node_process.set_options(options)
    }

    fn emit_event(&self, new_event: HanzoNodeManagerEvent) {
        let _ = self.event_broadcaster.send(new_event);
    }

    pub fn subscribe_to_events(
        &self,
    ) -> tokio::sync::broadcast::Receiver<HanzoNodeManagerEvent> {
        self.event_broadcaster.subscribe()
    }


}
