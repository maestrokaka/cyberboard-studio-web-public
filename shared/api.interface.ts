/* 前后端共享的类型写在这里 */

// 固定取值（状态、类型等）在这里定义一次，前后端都从这里导入，不另写取值数组或守卫：
// export const RECORD_TYPES = ['meeting', 'memo'] as const;
// export type RecordType = (typeof RECORD_TYPES)[number];
// export const isRecordType = (v: string): v is RecordType =>
//   (RECORD_TYPES as readonly string[]).includes(v);
// export const RECORD_TYPE_LABELS: Record<RecordType, string> = { meeting: '会议', memo: '备忘' };

export type StudioJsonValue =
  | null
  | boolean
  | number
  | string
  | StudioJsonValue[]
  | StudioJsonObject;

export interface StudioJsonObject {
  [key: string]: StudioJsonValue;
}

export const STUDIO_TASK_STATUSES = [
  'running', 'completed', 'failed', 'cancelled',
] as const;
export type StudioTaskStatus = (typeof STUDIO_TASK_STATUSES)[number];
export const isStudioTaskStatus = (value: string): value is StudioTaskStatus =>
  (STUDIO_TASK_STATUSES as readonly string[]).includes(value);
export const STUDIO_TASK_STATUS_LABELS: Record<StudioTaskStatus, string> = {
  running: '正在创作', completed: '创作完成', failed: '创作失败', cancelled: '已取消',
};

export interface StudioError {
  code: string;
  message: string;
}

export interface StudioTaskCredentials {
  requestId: string;
  cancelToken: string;
}

export interface StudioStartRequest extends StudioTaskCredentials {
  /** Existing Studio creation payload, excluding model settings and API keys. */
  payload: StudioJsonObject;
}

export interface StudioProgress {
  stage: string;
  message: string;
}

export interface StudioTaskResponse {
  requestId: string;
  status: StudioTaskStatus;
  progress?: StudioProgress;
  result?: StudioJsonValue;
  error?: StudioError;
}

export interface StudioHealthResponse {
  pythonReady: boolean;
  configured: boolean;
  provider: string;
  model: string;
  pythonVersion?: string;
  pillowVersion?: string;
  error?: StudioError;
  runtimeDiagnostics?: StudioRuntimeDiagnostics;
  /** Tasks are short-lived and held by the current server instance. */
  taskStorage: 'instance-memory';
}

export interface StudioRuntimeDiagnostics {
  platform: string;
  arch: string;
  packagedPythonExists: boolean;
  sourcePackagedPythonExists: boolean;
  workerExists: boolean;
  failureCode?: string;
  exitCode?: number | null;
}

export interface StudioWorkerResponse {
  result?: StudioJsonValue;
  error?: StudioError;
}

export interface StudioImagesRequest {
  images: StudioJsonObject[];
}
