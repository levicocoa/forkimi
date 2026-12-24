use discord_rich_presence::{
    activity::{Activity, ActivityType, Assets, Timestamps},
    DiscordIpc, DiscordIpcClient,
};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

const BUILD_CLIENT_ID: Option<&str> = option_env!("DISCORD_CLIENT_ID");

pub struct PresenceState {
    client_id: Option<String>,
    client: Mutex<Option<DiscordIpcClient>>,
}

impl Default for PresenceState {
    fn default() -> Self {
        let client_id = std::env::var("DISCORD_CLIENT_ID")
            .ok()
            .or_else(|| BUILD_CLIENT_ID.map(str::to_owned))
            .unwrap_or_default();
        let client_id = client_id.trim();
        Self {
            client_id: client_id
                .parse::<u64>()
                .ok()
                .filter(|&id| id > 0)
                .map(|_| client_id.to_owned()),
            client: Mutex::new(None),
        }
    }
}

impl PresenceState {
    fn update(&self, activity: Activity<'_>) -> Result<(), String> {
        let Some(id) = &self.client_id else {
            return Ok(());
        };
        let mut client = self.client.lock().map_err(|err| err.to_string())?;
        if client.is_none() {
            let mut connection = DiscordIpcClient::new(id);
            connection.connect().map_err(|err| err.to_string())?;
            *client = Some(connection);
        }

        if let Some(connection) = client.as_mut() {
            let response = connection
                .set_activity(activity)
                .and_then(|()| connection.recv());
            match response {
                Ok((1, data)) if data["evt"] == "ERROR" => {
                    return Err(data["data"]["message"]
                        .as_str()
                        .unwrap_or("Discord rejected the activity")
                        .to_owned());
                }
                Ok((1, _)) => return Ok(()),
                _ => {}
            }
        }

        // Discard a stale connection so the next update can reconnect.
        if let Some(mut connection) = client.take() {
            let _ = connection.close();
        }
        Err("Discord IPC disconnected".into())
    }

    fn clear(&self) -> Result<(), String> {
        let mut client = self.client.lock().map_err(|err| err.to_string())?;
        if let Some(mut connection) = client.take() {
            let cleared = connection.clear_activity();
            let closed = connection.close();
            cleared.and(closed).map_err(|err| err.to_string())?;
        }
        Ok(())
    }

    pub fn shutdown(&self) {
        // Never wait for an outstanding Discord IPC read on the event loop.
        if let Ok(mut client) = self.client.try_lock() {
            if let Some(mut connection) = client.take() {
                let _ = connection.clear_activity();
                let _ = connection.close();
            }
        }
    }
}

fn discord_text(value: &str) -> String {
    value.chars().take(128).collect()
}

#[tauri::command(rename_all = "snake_case")]
#[allow(clippy::too_many_arguments)]
pub async fn set_presence(
    app: AppHandle,
    details: String,
    state: String,
    start_timestamp: Option<i64>,
    end_timestamp: Option<i64>,
    large_image: Option<String>,
    large_text: Option<String>,
    activity_type: Option<u8>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut activity = Activity::new()
            .details(discord_text(&details))
            .state(discord_text(&state));
        if activity_type == Some(ActivityType::Watching as u8) {
            activity = activity.activity_type(ActivityType::Watching);
        }
        if let (Some(start), Some(end)) = (start_timestamp, end_timestamp) {
            if start > 0 && end > start {
                activity = activity.timestamps(Timestamps::new().start(start).end(end));
            }
        }
        if let Some(image) = large_image.filter(|image| !image.trim().is_empty()) {
            let mut assets = Assets::new().large_image(image);
            if let Some(text) = large_text {
                assets = assets.large_text(discord_text(&text));
            }
            activity = activity.assets(assets);
        }
        app.state::<PresenceState>().update(activity)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn clear_presence(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<PresenceState>().clear())
        .await
        .map_err(|err| err.to_string())?
}
