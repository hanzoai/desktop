use std::path::PathBuf;

use crate::hardware::{hardware_get_summary, RequirementsStatus};
use serde::{Deserialize, Serialize};

/// It matches ENV variables names from HanzoNode
#[derive(Serialize, Deserialize, Clone)]
pub struct HanzoNodeOptions {
    pub node_api_ip: Option<String>,
    pub node_api_port: Option<String>,
    pub node_ws_port: Option<String>,
    pub node_https_port: Option<String>,
    pub node_ip: Option<String>,
    pub node_port: Option<String>,
    pub global_identity_name: Option<String>,
    pub node_storage_path: Option<String>,
    pub embeddings_server_url: Option<String>,
    pub first_device_needs_registration_code: Option<String>,
    pub initial_agent_names: Option<String>,
    pub initial_agent_urls: Option<String>,
    pub initial_agent_models: Option<String>,
    pub initial_agent_api_keys: Option<String>,
    pub starting_num_qr_devices: Option<String>,
    pub log_all: Option<String>,
    pub proxy_identity: Option<String>,
    pub rpc_url: Option<String>,
    pub default_embedding_model: Option<String>,
    pub supported_embedding_models: Option<String>,
    pub hanzo_tools_runner_deno_binary_path: Option<String>,
    pub hanzo_tools_runner_uv_binary_path: Option<String>,
    pub hanzo_store_url: Option<String>,
    pub secret_desktop_installation_proof_key: Option<String>,
}

fn non_empty(opt: Option<String>) -> Option<String> {
    opt.filter(|s| !s.is_empty())
}

fn target_triple() -> &'static str {
    if cfg!(target_os = "windows") {
        if cfg!(target_arch = "aarch64") {
            "aarch64-pc-windows-msvc"
        } else {
            "x86_64-pc-windows-msvc"
        }
    } else if cfg!(target_os = "macos") {
        if cfg!(target_arch = "aarch64") {
            "aarch64-apple-darwin"
        } else {
            "x86_64-apple-darwin"
        }
    } else if cfg!(target_arch = "aarch64") {
        "aarch64-unknown-linux-gnu"
    } else {
        "x86_64-unknown-linux-gnu"
    }
}

fn resolve_runner_binary(name: &str, app_resource_dir: Option<&std::path::Path>) -> String {
    let ext = std::env::consts::EXE_SUFFIX;
    let plain = format!("{name}{ext}");
    let suffixed = format!("{name}-{}{ext}", target_triple());

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(&plain));
            candidates.push(dir.join(&suffixed));
            candidates.push(
                dir.join("external-binaries")
                    .join("hanzo-node")
                    .join("hanzo-tools-runner-resources")
                    .join(&suffixed),
            );
        }
    }
    if let Some(res) = app_resource_dir {
        candidates.push(res.join(&plain));
        candidates.push(res.join(&suffixed));
        candidates.push(
            res.join("external-binaries")
                .join("hanzo-node")
                .join("hanzo-tools-runner-resources")
                .join(&suffixed),
        );
    }
    if let Some(home) = dirs::home_dir() {
        candidates.push(home.join(".local").join("bin").join(&plain));
        candidates.push(home.join(".deno").join("bin").join(&plain));
        candidates.push(home.join(".cargo").join("bin").join(&plain));
    }
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            candidates.push(dir.join(&plain));
        }
    }
    for c in &candidates {
        if c.is_file() {
            return c.to_string_lossy().into_owned();
        }
    }
    candidates
        .into_iter()
        .next()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or(plain)
}

impl HanzoNodeOptions {
    pub fn with_app_options(
        app_resource_dir: PathBuf,
        app_data_dir: PathBuf,
    ) -> HanzoNodeOptions {
        let default_node_storage_path = app_data_dir
            .join("node_storage")
            .to_string_lossy()
            .to_string();
        log::debug!("Node storage path: {:?}", default_node_storage_path);
        HanzoNodeOptions {
            node_storage_path: Some(default_node_storage_path),
            hanzo_tools_runner_deno_binary_path: Some(resolve_runner_binary(
                "deno",
                Some(&app_resource_dir),
            )),
            hanzo_tools_runner_uv_binary_path: Some(resolve_runner_binary(
                "uv",
                Some(&app_resource_dir),
            )),
            ..Default::default()
        }
    }

    pub fn default_initial_model() -> String {
        "hanzo-backend:FREE_TEXT_INFERENCE".to_string()
    }

    pub fn from_merge(
        base_options: HanzoNodeOptions,
        options: HanzoNodeOptions,
    ) -> HanzoNodeOptions {
        let default_options = HanzoNodeOptions::default();
        let pick = |a: Option<String>, b: Option<String>, d: Option<String>| {
            non_empty(a).or_else(|| non_empty(b)).or_else(|| non_empty(d))
        };
        HanzoNodeOptions {
            node_api_ip: pick(options.node_api_ip, base_options.node_api_ip, default_options.node_api_ip),
            node_api_port: pick(options.node_api_port, base_options.node_api_port, default_options.node_api_port),
            node_ws_port: pick(options.node_ws_port, base_options.node_ws_port, default_options.node_ws_port),
            node_ip: pick(options.node_ip, base_options.node_ip, default_options.node_ip),
            node_port: pick(options.node_port, base_options.node_port, default_options.node_port),
            node_https_port: pick(options.node_https_port, base_options.node_https_port, default_options.node_https_port),
            global_identity_name: pick(options.global_identity_name, base_options.global_identity_name, default_options.global_identity_name),
            node_storage_path: pick(options.node_storage_path, base_options.node_storage_path, default_options.node_storage_path),
            embeddings_server_url: pick(options.embeddings_server_url, base_options.embeddings_server_url, default_options.embeddings_server_url),
            first_device_needs_registration_code: pick(
                options.first_device_needs_registration_code,
                base_options.first_device_needs_registration_code,
                default_options.first_device_needs_registration_code,
            ),
            initial_agent_names: pick(options.initial_agent_names, base_options.initial_agent_names, default_options.initial_agent_names),
            initial_agent_urls: pick(options.initial_agent_urls, base_options.initial_agent_urls, default_options.initial_agent_urls),
            initial_agent_models: pick(options.initial_agent_models, base_options.initial_agent_models, default_options.initial_agent_models),
            initial_agent_api_keys: pick(options.initial_agent_api_keys, base_options.initial_agent_api_keys, default_options.initial_agent_api_keys),
            starting_num_qr_devices: pick(options.starting_num_qr_devices, base_options.starting_num_qr_devices, default_options.starting_num_qr_devices),
            log_all: pick(options.log_all, base_options.log_all, default_options.log_all),
            rpc_url: pick(options.rpc_url, base_options.rpc_url, default_options.rpc_url),
            default_embedding_model: pick(
                options.default_embedding_model,
                base_options.default_embedding_model,
                default_options.default_embedding_model,
            ),
            supported_embedding_models: pick(
                options.supported_embedding_models,
                base_options.supported_embedding_models,
                default_options.supported_embedding_models,
            ),
            hanzo_tools_runner_deno_binary_path: pick(
                options.hanzo_tools_runner_deno_binary_path,
                base_options.hanzo_tools_runner_deno_binary_path,
                default_options.hanzo_tools_runner_deno_binary_path,
            ),
            hanzo_tools_runner_uv_binary_path: pick(
                options.hanzo_tools_runner_uv_binary_path,
                base_options.hanzo_tools_runner_uv_binary_path,
                default_options.hanzo_tools_runner_uv_binary_path,
            ),
            hanzo_store_url: pick(options.hanzo_store_url, base_options.hanzo_store_url, default_options.hanzo_store_url),
            secret_desktop_installation_proof_key: default_options
                .secret_desktop_installation_proof_key,
            proxy_identity: default_options.proxy_identity,
        }
    }
}
impl Default for HanzoNodeOptions {
    fn default() -> HanzoNodeOptions {
        let hanzo_tools_runner_deno_binary_path = resolve_runner_binary("deno", None);
        let hanzo_tools_runner_uv_binary_path = resolve_runner_binary("uv", None);

        HanzoNodeOptions {
            node_api_ip: Some("127.0.0.1".to_string()),
            node_api_port: Some("3690".to_string()),
            // The frontend's chat WebSocket connects to apiPort+1 (see
        // websocket-message.tsx). API port is 3690, so the WS server MUST be 3691
        // or chat streams never connect and every chat hangs forever.
        node_ws_port: Some("3691".to_string()),
            node_ip: Some("127.0.0.1".to_string()),
            node_port: Some("3692".to_string()),
            node_https_port: Some("3693".to_string()),
            global_identity_name: None,
            node_storage_path: Some("./".to_string()),
            // Inference and embedding both go to api.hanzo.ai, the one API
            // origin: /v1/chat/completions and /v1/embeddings. Chain mining
            // checkpoints go through the native RPC.
            embeddings_server_url: Some("https://api.hanzo.ai".to_string()),
            first_device_needs_registration_code: Some("false".to_string()),
            initial_agent_urls: Some(
                "https://api.hanzo.ai,https://api.hanzo.ai".to_string(),
            ),
            // Brand-aware agent names: "zoo_free_trial,zoo_code_gen" when
            // compiled with BRAND=zoo, "hanzo_free_trial,hanzo_code_gen"
            // otherwise. The agent ID is what surfaces as the display name
            // (formatText("zoo_free_trial") -> "Zoo Free Trial").
            // option_env! reads the env at *compile time* and bakes it in.
            initial_agent_names: Some(
                if option_env!("BRAND") == Some("zoo") {
                    "zoo_free_trial,zoo_code_gen".to_string()
                } else {
                    "hanzo_free_trial,hanzo_code_gen".to_string()
                },
            ),
            initial_agent_models: Some(
                "hanzo-backend:FREE_TEXT_INFERENCE,hanzo-backend:CODE_GENERATOR".to_string(),
            ),
            initial_agent_api_keys: Some("'',''".to_string()),
            starting_num_qr_devices: Some("0".to_string()),
            log_all: Some("1".to_string()),
            proxy_identity: Some("@@libp2p_relayer.sep-hanzo".to_string()),
            rpc_url: Some("https://sepolia.base.org".to_string()),
            // 384-dim model that matches hanzo-node's hardcoded DB schema.
            // The bundled Ollama's `snowflake-arctic-embed:xs` tag actually
            // points at gemma-300M which returns 768-dim — schema mismatch.
            default_embedding_model: Some("all-minilm:l6-v2".to_string()),
            supported_embedding_models: Some("snowflake-arctic-embed:xs,embeddinggemma:300m,all-minilm:l6-v2".to_string()),
            hanzo_tools_runner_deno_binary_path: Some(hanzo_tools_runner_deno_binary_path),
            hanzo_tools_runner_uv_binary_path: Some(hanzo_tools_runner_uv_binary_path),
            hanzo_store_url: Some("https://api.hanzo.ai".to_string()),
            secret_desktop_installation_proof_key: option_env!(
                "SECRET_DESKTOP_INSTALLATION_PROOF_KEY"
            )
            .and_then(|s| Some(s.to_string())),
        }
    }
}
