/** What the panel can edit for each kind of OBS source (by OBS's unversioned kind id). Other kinds get raw JSON. */
export type FieldType = "text" | "textarea" | "number" | "bool" | "list" | "path";

export interface FieldSpec {
  key: string;
  label: string;
  type: FieldType;
}

export const KIND_FIELDS: Record<string, FieldSpec[]> = {
  browser_source: [
    { key: "url", label: "Address (URL)", type: "text" },
    { key: "width", label: "Width", type: "number" },
    { key: "height", label: "Height", type: "number" },
    { key: "css", label: "Custom CSS", type: "textarea" },
    { key: "shutdown", label: "Shut down when hidden", type: "bool" },
    { key: "restart_when_active", label: "Refresh when shown", type: "bool" },
  ],
  text_gdiplus: [{ key: "text", label: "Text", type: "textarea" }],
  text_ft2_source: [{ key: "text", label: "Text", type: "textarea" }],
  image_source: [{ key: "file", label: "Image file", type: "path" }],
  ffmpeg_source: [
    { key: "local_file", label: "Media file", type: "path" },
    { key: "looping", label: "Loop", type: "bool" },
    { key: "restart_on_activate", label: "Restart when shown", type: "bool" },
  ],
  game_capture: [
    { key: "capture_mode", label: "Mode", type: "list" },
    { key: "window", label: "Window", type: "list" },
    { key: "capture_cursor", label: "Capture cursor", type: "bool" },
    { key: "capture_audio", label: "Capture audio", type: "bool" },
  ],
  window_capture: [
    { key: "window", label: "Window", type: "list" },
    { key: "cursor", label: "Capture cursor", type: "bool" },
    { key: "capture_audio", label: "Capture audio", type: "bool" },
  ],
  monitor_capture: [
    { key: "monitor_id", label: "Screen", type: "list" },
    { key: "capture_cursor", label: "Capture cursor", type: "bool" },
  ],
  dshow_input: [{ key: "video_device_id", label: "Camera", type: "list" }],
  wasapi_input_capture: [{ key: "device_id", label: "Device", type: "list" }],
  wasapi_output_capture: [{ key: "device_id", label: "Device", type: "list" }],
  wasapi_process_output_capture: [{ key: "window", label: "App", type: "list" }],
  // Linux (OBS's linux-capture, linux-pipewire, linux-v4l2 and linux-pulseaudio plugins).
  xshm_input: [
    { key: "screen", label: "Screen", type: "list" },
    { key: "show_cursor", label: "Capture cursor", type: "bool" },
  ],
  xcomposite_input: [
    { key: "capture_window", label: "Window", type: "list" },
    { key: "show_cursor", label: "Capture cursor", type: "bool" },
  ],
  "pipewire-screen-capture-source": [{ key: "ShowCursor", label: "Capture cursor", type: "bool" }],
  v4l2_input: [{ key: "device_id", label: "Camera", type: "list" }],
  pulse_input_capture: [{ key: "device_id", label: "Device", type: "list" }],
  pulse_output_capture: [{ key: "device_id", label: "Device", type: "list" }],
  color_source: [
    { key: "width", label: "Width", type: "number" },
    { key: "height", label: "Height", type: "number" },
  ],
};

export const KIND_LABELS: Record<string, string> = {
  browser_source: "Browser",
  text_gdiplus: "Text",
  text_ft2_source: "Text",
  image_source: "Image",
  ffmpeg_source: "Media file",
  vlc_source: "VLC playlist",
  game_capture: "Game capture",
  window_capture: "Window capture",
  monitor_capture: "Display capture",
  dshow_input: "Video capture device",
  wasapi_input_capture: "Audio input",
  wasapi_output_capture: "Audio output",
  wasapi_process_output_capture: "App audio",
  xshm_input: "Screen capture (X11)",
  xcomposite_input: "Window capture (X11)",
  "pipewire-screen-capture-source": "Screen capture (PipeWire)",
  v4l2_input: "Video capture device",
  pulse_input_capture: "Audio input",
  pulse_output_capture: "Audio output",
  color_source: "Color",
  image_slide_show: "Slide show",
  scene: "Scene",
  group: "Group",
};

/** Kinds offered under "Add source", in this order; each OBS offers the ones it has (Windows or Linux kinds). */
export const ADDABLE_KINDS = [
  "game_capture",
  "window_capture",
  "xcomposite_input",
  "monitor_capture",
  "pipewire-screen-capture-source",
  "xshm_input",
  "dshow_input",
  "v4l2_input",
  "browser_source",
  "text_gdiplus",
  "text_ft2_source",
  "image_source",
  "ffmpeg_source",
  "color_source",
  "wasapi_input_capture",
  "pulse_input_capture",
  "wasapi_output_capture",
  "pulse_output_capture",
  "wasapi_process_output_capture",
];

/** Offered only when OBS lacks the other kind (OBS on Windows has both texts; Linux has only FreeType 2). */
export const ONLY_WITHOUT: Record<string, string> = { text_ft2_source: "text_gdiplus" };

/** "text_gdiplus_v3" → "text_gdiplus" */
export function unversioned(kind: string): string {
  return kind.replace(/_v\d+$/, "");
}

export function kindLabel(kind: string): string {
  return KIND_LABELS[unversioned(kind)] ?? unversioned(kind).replace(/_/g, " ");
}

export type MonitorType = "none" | "monitor" | "both";
export const MONITOR_TO_OBS: Record<MonitorType, string> = {
  none: "OBS_MONITORING_TYPE_NONE",
  monitor: "OBS_MONITORING_TYPE_MONITOR_ONLY",
  both: "OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT",
};
export function monitorFromObs(v: string | undefined): MonitorType {
  if (v === "OBS_MONITORING_TYPE_MONITOR_ONLY") return "monitor";
  if (v === "OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT") return "both";
  return "none";
}

export type MediaAction = "play" | "pause" | "restart" | "stop";
export const MEDIA_TO_OBS: Record<MediaAction, string> = {
  play: "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY",
  pause: "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE",
  restart: "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART",
  stop: "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP",
};

export type TransformPreset = "fit" | "stretch" | "center" | "reset";
