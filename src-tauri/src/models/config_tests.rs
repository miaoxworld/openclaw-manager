use super::ModelConfig;
use serde_json::{json, Value};

fn ipc_model() -> Value {
    json!({
        "id": "MiniMax-M3.1-Flash", "name": "MiniMax M3.1 Flash",
        "api": null, "input": ["text", "image", "video"],
        "context_window": 1000000, "max_tokens": 524288, "reasoning": true,
        "cost": {"input": 0.15, "output": 0.6, "cache_read": 0.015, "cache_write": null}
    })
}

#[test]
fn ipc_fields_survive_openclaw_config_serialization() {
    let model: ModelConfig = serde_json::from_str(&ipc_model().to_string()).unwrap();
    for protocol in ["anthropic-messages", "openai-completions"] {
        let serialized = model.to_provider_json(protocol, None).to_string();
        let saved: Value = serde_json::from_str(&serialized).unwrap();
        assert_eq!(saved["id"], "MiniMax-M3.1-Flash");
        assert_eq!(saved["api"], protocol);
        assert_eq!(saved["contextWindow"], 1000000);
        assert_eq!(saved["maxTokens"], 524288);
        assert_eq!(saved["reasoning"], true);
        assert_eq!(saved["input"], json!(["text", "image", "video"]));
        assert_eq!(saved["cost"]["cacheRead"], 0.015);
        assert!(saved["cost"].get("cacheWrite").is_none());
        assert!(saved.get("thinking").is_none());
        assert!(saved.get("service_tier").is_none());
        let decoded: ModelConfig = serde_json::from_value(saved.clone()).unwrap();
        assert_eq!(decoded.to_provider_json(protocol, None), saved);
    }
}

#[test]
fn saved_legacy_custom_and_current_models_keep_all_settings() {
    for id in [
        "minimax-m2.1",
        "MiniMax-M2.7",
        "MiniMax-M3",
        "MiniMax-M3.1-Flash",
        "custom-model",
    ] {
        let saved = json!({
            "id": id, "name": "Saved name", "api": "custom-protocol", "input": ["text", "image"],
            "contextWindow": 12345, "maxTokens": 1234, "reasoning": false,
            "cost": {"input": 4, "output": 8, "cacheRead": 1, "cacheWrite": 2},
            "compat": {"supportsDeveloperRole": false}, "headers": {"X-Custom": "fixture"}
        });
        let mut incoming = ipc_model();
        incoming["id"] = json!(id);
        let model: ModelConfig = serde_json::from_value(incoming).unwrap();
        assert_eq!(
            model.to_provider_json("anthropic-messages", Some(&saved)),
            saved
        );
    }
}

#[test]
fn explicit_custom_model_is_not_replaced_with_a_preset() {
    let mut incoming = ipc_model();
    incoming["id"] = json!("legacy-explicit-request");
    incoming["api"] = json!("openai-completions");
    incoming["max_tokens"] = json!(1024);
    incoming["reasoning"] = json!(false);
    incoming["cost"]["cache_write"] = json!(0.25);
    let model: ModelConfig = serde_json::from_value(incoming).unwrap();
    let saved = model.to_provider_json("anthropic-messages", None);
    assert_eq!(saved["id"], "legacy-explicit-request");
    assert_eq!(saved["api"], "openai-completions");
    assert_eq!(saved["maxTokens"], 1024);
    assert_eq!(saved["reasoning"], false);
    assert_eq!(saved["cost"]["cacheWrite"], 0.25);
}
