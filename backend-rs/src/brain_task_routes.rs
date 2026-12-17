//! Routes for Brain task coordination and task agent credentials.
//!
//! Mounted at `/api/superagent/brain` alongside the read-only explorer routes.
//! Credential payloads are only ever returned from these operator-authenticated
//! responses and carry `Cache-Control: no-store`.

use axum::extract::Path as AxumPath;
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::brain;
use crate::brain_credentials;
use crate::brain_tasks;

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

fn no_store(mut response: Response) -> Response {
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-store"),
    );
    response
}

fn string_field<'a>(body: &'a Value, name: &str) -> &'a str {
    body.get(name).and_then(|value| value.as_str()).unwrap_or_default()
}

pub async fn list(AxumPath(session_id): AxumPath<String>) -> Response {
    let root = brain::config_root();
    match brain_tasks::list(&root, &session_id) {
        Ok(tasks) => Json(json!({ "tasks": tasks })).into_response(),
        Err(_) => error(StatusCode::NOT_FOUND, "Brain tasks unavailable."),
    }
}

pub async fn create(AxumPath(session_id): AxumPath<String>, Json(body): Json<Value>) -> Response {
    let root = brain::config_root();
    let title = string_field(&body, "title").to_string();
    let agents: Vec<String> = match body.get("agentIds") {
        Some(Value::Array(values)) => values
            .iter()
            .filter_map(|value| value.as_str().map(|text| text.to_string()))
            .collect(),
        _ => vec!["main".to_string()],
    };

    let task = match brain_tasks::create(&root, &session_id, &title, &agents) {
        Ok(task) => task,
        Err(_) => return error(StatusCode::CONFLICT, "Brain task creation rejected."),
    };

    let credentials = match brain_credentials::issue(
        &root,
        &session_id,
        &task.task_id,
        24 * 60 * 60 * 1000,
    ) {
        Ok(tokens) => tokens,
        Err(_) => return error(StatusCode::CONFLICT, "Brain task creation rejected."),
    };

    let recovery = match brain_credentials::issue_recovery(&root, &session_id, &task.task_id) {
        Ok(token) => token,
        Err(_) => return error(StatusCode::CONFLICT, "Brain task creation rejected."),
    };

    let mut payload = serde_json::to_value(&task).unwrap_or_else(|_| json!({}));
    if let Value::Object(map) = &mut payload {
        map.insert("credentials".to_string(), json!(credentials));
        map.insert("ownerRecoveryCredential".to_string(), json!(recovery));
    }

    no_store(Json(payload).into_response().with_status(StatusCode::CREATED))
}

trait WithStatus {
    fn with_status(self, status: StatusCode) -> Response;
}

impl WithStatus for Response {
    fn with_status(self, status: StatusCode) -> Response {
        let (mut parts, body) = self.into_parts();
        parts.status = status;
        Response::from_parts(parts, body)
    }
}

pub async fn get(
    AxumPath((session_id, task_id)): AxumPath<(String, String)>,
) -> Response {
    let root = brain::config_root();
    match brain_tasks::inspect(&root, &session_id, &task_id) {
        Ok(task) => Json(task).into_response(),
        Err(_) => error(StatusCode::NOT_FOUND, "Brain task not found."),
    }
}

pub async fn resume(
    AxumPath((session_id, task_id)): AxumPath<(String, String)>,
) -> Response {
    let root = brain::config_root();
    match brain_tasks::resume(&root, &session_id, &task_id) {
        Ok(value) => Json(value).into_response(),
        Err(_) => error(StatusCode::NOT_FOUND, "Brain task checkpoint unavailable."),
    }
}

pub async fn claim(
    AxumPath((session_id, task_id)): AxumPath<(String, String)>,
    Json(body): Json<Value>,
) -> Response {
    let root = brain::config_root();
    let agent = string_field(&body, "agentId").to_string();
    match brain_tasks::claim(&root, &session_id, &task_id, &agent) {
        Ok(value) => Json(value).into_response(),
        Err(_) => error(StatusCode::CONFLICT, "Task claim denied."),
    }
}

pub async fn transfer(
    AxumPath((session_id, task_id)): AxumPath<(String, String)>,
    Json(body): Json<Value>,
) -> Response {
    let root = brain::config_root();
    let from = string_field(&body, "agentId").to_string();
    let to = string_field(&body, "toAgent").to_string();
    match brain_tasks::transfer(&root, &session_id, &task_id, &from, &to) {
        Ok(value) => Json(value).into_response(),
        Err(_) => error(StatusCode::CONFLICT, "Task ownership transfer denied."),
    }
}

pub async fn checkpoint(
    AxumPath((session_id, task_id)): AxumPath<(String, String)>,
    Json(body): Json<Value>,
) -> Response {
    let root = brain::config_root();
    let agent = string_field(&body, "agentId").to_string();
    let note = string_field(&body, "note").to_string();
    let next_step = string_field(&body, "nextStep").to_string();
    let artifacts: Vec<String> = body
        .get("artifactPaths")
        .and_then(|value| value.as_array())
        .map(|values| {
            values
                .iter()
                .filter_map(|value| value.as_str().map(|text| text.to_string()))
                .collect()
        })
        .unwrap_or_default();

    match brain_tasks::checkpoint(
        &root,
        &session_id,
        &task_id,
        &agent,
        &note,
        &next_step,
        &artifacts,
    ) {
        Ok(value) => Json(value).into_response(),
        Err(_) => error(StatusCode::CONFLICT, "Task checkpoint rejected."),
    }
}

pub async fn status(
    AxumPath((session_id, task_id)): AxumPath<(String, String)>,
    Json(body): Json<Value>,
) -> Response {
    let root = brain::config_root();
    let agent = string_field(&body, "agentId").to_string();
    let target = string_field(&body, "status").to_string();
    match brain_tasks::update_status(&root, &session_id, &task_id, &agent, &target) {
        Ok(task) => Json(task).into_response(),
        Err(_) => error(StatusCode::CONFLICT, "Task status update denied."),
    }
}

pub async fn handoff(
    AxumPath((session_id, task_id)): AxumPath<(String, String)>,
    Json(body): Json<Value>,
) -> Response {
    let root = brain::config_root();
    let from = string_field(&body, "agentId").to_string();
    let to = string_field(&body, "toAgent").to_string();
    let file_path = string_field(&body, "filePath").to_string();
    match brain_tasks::handoff(&root, &session_id, &task_id, &from, &to, &file_path) {
        Ok(value) => Json(value).into_response(),
        Err(_) => error(StatusCode::CONFLICT, "Task artifact handoff denied."),
    }
}

pub async fn credentials(
    AxumPath((session_id, task_id)): AxumPath<(String, String)>,
) -> Response {
    let root = brain::config_root();
    match brain_credentials::status(&root, &session_id, &task_id) {
        Ok(agents) => no_store(Json(json!({ "agents": agents })).into_response()),
        Err(_) => error(StatusCode::NOT_FOUND, "Task credentials unavailable."),
    }
}

pub async fn credential_audit(
    AxumPath((session_id, task_id)): AxumPath<(String, String)>,
) -> Response {
    let root = brain::config_root();
    match brain_credentials::audit(&root, &session_id, &task_id) {
        Ok(entries) => no_store(Json(json!({ "entries": entries })).into_response()),
        Err(_) => error(StatusCode::NOT_FOUND, "Credential audit unavailable."),
    }
}

pub async fn rotate(
    AxumPath((session_id, task_id, agent_id)): AxumPath<(String, String, String)>,
    Json(body): Json<Value>,
) -> Response {
    if body.get("confirm").and_then(|value| value.as_bool()) != Some(true) {
        return error(StatusCode::CONFLICT, "Credential rotation rejected.");
    }

    let root = brain::config_root();
    match brain_credentials::rotate(
        &root,
        &session_id,
        &task_id,
        &agent_id,
        24 * 60 * 60 * 1000,
    ) {
        Ok(value) => no_store(Json(value).into_response()),
        Err(_) => error(StatusCode::CONFLICT, "Credential rotation rejected."),
    }
}

pub async fn revoke(
    AxumPath((session_id, task_id, agent_id)): AxumPath<(String, String, String)>,
    Json(body): Json<Value>,
) -> Response {
    if body.get("confirm").and_then(|value| value.as_bool()) != Some(true) {
        return error(StatusCode::CONFLICT, "Credential revocation rejected.");
    }

    let root = brain::config_root();
    match brain_credentials::revoke(&root, &session_id, &task_id, &agent_id) {
        Ok(value) => no_store(Json(value).into_response()),
        Err(_) => error(StatusCode::CONFLICT, "Credential revocation rejected."),
    }
}
