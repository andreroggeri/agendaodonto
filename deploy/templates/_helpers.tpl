{{- define "agendaodonto.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Fully qualified app name. If the release name contains the chart name it is used as is.
*/}}
{{- define "agendaodonto.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{- define "agendaodonto.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Selector labels. Call with (dict "root" $ "component" "web").
*/}}
{{- define "agendaodonto.selectorLabels" -}}
app.kubernetes.io/name: {{ include "agendaodonto.name" .root }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end }}

{{/*
Common labels. Call with (dict "root" $ "component" "web").
*/}}
{{- define "agendaodonto.labels" -}}
helm.sh/chart: {{ include "agendaodonto.chart" .root }}
{{ include "agendaodonto.selectorLabels" . }}
app.kubernetes.io/version: {{ .root.Values.image.tag | quote }}
app.kubernetes.io/managed-by: {{ .root.Release.Service }}
{{- end }}

{{/*
Env shared by every backend container: web, worker, worker-ai, beat and the migration job.
*/}}
{{- define "agendaodonto.backendEnv" -}}
- name: DJANGO_SECRET_KEY
  valueFrom:
    secretKeyRef:
      name: {{ .Values.appSecret }}
      key: django-secret-key
- name: SERVICE_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ .Values.appSecret }}
      key: service-token
# Kubelet probes send this host; messaging calls the web Service by name.
- name: DJANGO_ALLOWED_HOSTS
  value: {{ printf "%s,%s-web" .Values.hosts.api (include "agendaodonto.fullname" .) | quote }}
- name: DJANGO_CSRF_TRUSTED_ORIGINS
  value: {{ printf "https://%s,https://%s" .Values.hosts.webapp .Values.hosts.api | quote }}
- name: WEBAPP_ORIGIN
  value: {{ printf "https://%s" .Values.hosts.webapp | quote }}
- name: POSTGRES_HOST
  value: {{ .Values.database.app.host | quote }}
- name: POSTGRES_DB
  value: {{ .Values.database.app.name | quote }}
- name: POSTGRES_USER
  valueFrom:
    secretKeyRef:
      name: {{ .Values.database.app.secret }}
      key: username
- name: POSTGRES_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ .Values.database.app.secret }}
      key: password
- name: CELERY_BROKER_URL
  value: {{ .Values.redisUrl | quote }}
- name: MESSAGING_URL
  value: {{ printf "http://%s-messaging:3000" (include "agendaodonto.fullname" .) | quote }}
- name: MESSAGING_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ .Values.appSecret }}
      key: messaging-token
- name: AI_BASE_URL
  value: {{ .Values.ai.baseUrl | quote }}
- name: AI_WHISPER_URL
  value: {{ .Values.ai.whisperUrl | quote }}
- name: AI_API_KEY
  valueFrom:
    secretKeyRef:
      name: {{ .Values.appSecret }}
      key: ai-api-key
      optional: true
- name: AI_MODEL
  value: {{ .Values.ai.models.default | quote }}
- name: AI_MODEL_REPLIES
  value: {{ .Values.ai.models.replies | quote }}
- name: AI_MODEL_EXTRACTION
  value: {{ .Values.ai.models.extraction | quote }}
- name: AI_MODEL_VISION
  value: {{ .Values.ai.models.vision | quote }}
- name: AI_MODEL_ASSISTANT
  value: {{ .Values.ai.models.assistant | quote }}
- name: AI_MODEL_EMBEDDINGS
  value: {{ .Values.ai.models.embeddings | quote }}
- name: AI_THINKING_BUDGET_TOKENS
  value: {{ .Values.ai.thinkingBudgetTokens | toString | quote }}
{{- with .Values.backend.env }}
{{ toYaml . }}
{{- end }}
{{- end }}

{{/*
Card photo store (S3 on Garage) env for web, worker and beat only. Empty endpoint turns card capture off.
*/}}
{{- define "agendaodonto.cardPhotosEnv" -}}
- name: CARD_PHOTOS_S3_ENDPOINT
  value: {{ .Values.cardPhotos.endpoint | quote }}
- name: CARD_PHOTOS_S3_BUCKET
  value: {{ .Values.cardPhotos.bucket | quote }}
- name: CARD_PHOTOS_S3_REGION
  value: {{ .Values.cardPhotos.region | quote }}
- name: CARD_PHOTOS_S3_ACCESS_KEY_ID
  valueFrom:
    secretKeyRef:
      name: {{ .Values.appSecret }}
      key: card-photos-s3-access-key-id
      optional: true
- name: CARD_PHOTOS_S3_SECRET_ACCESS_KEY
  valueFrom:
    secretKeyRef:
      name: {{ .Values.appSecret }}
      key: card-photos-s3-secret-access-key
      optional: true
{{- end }}

{{- define "agendaodonto.backendImage" -}}
{{ .Values.image.backend }}:{{ .Values.image.tag }}
{{- end }}

{{/*
Where pods may run: nodeSelector and affinity, the same for every pod in the chart.
*/}}
{{- define "agendaodonto.placement" -}}
{{- with .Values.nodeSelector }}
nodeSelector:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.affinity }}
affinity:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- end }}

{{/*
The pods that run Django and call messaging and the AI service: web, worker, worker-ai.
*/}}
{{- define "agendaodonto.backendPodSelector" -}}
matchLabels:
  app.kubernetes.io/name: {{ include "agendaodonto.name" . }}
  app.kubernetes.io/instance: {{ .Release.Name }}
matchExpressions:
  - key: app.kubernetes.io/component
    operator: In
    values:
      - web
      - worker
      - worker-ai
{{- end }}
