{{- define "newsroom.labels" -}}
app.kubernetes.io/part-of: newsroom
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end }}

{{/* Restarts pods when config or secrets change, since env vars are read only at start. */}}
{{- define "newsroom.configChecksum" -}}
checksum/config: {{ include (print $.Template.BasePath "/config.yaml") . | sha256sum }}
{{- end }}

{{/* Rolling update settings shared by every Deployment. */}}
{{- define "newsroom.rollingUpdate" -}}
strategy:
  type: RollingUpdate
  rollingUpdate:
    maxUnavailable: 0 # never drop below the wanted count during a deploy
    maxSurge: 1       # start one new pod, wait until it's ready, then stop one old pod
{{- end }}
