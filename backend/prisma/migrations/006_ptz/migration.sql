-- M4 PTZ: per-camera ONVIF control-plane details (06-api-spec §1.2).
-- Passwords are write-only (never serialized); reads redact like RTSP credentials.
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS onvif_host VARCHAR(255);
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS onvif_port INT;
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS onvif_user VARCHAR(100);
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS onvif_pass VARCHAR(255);
