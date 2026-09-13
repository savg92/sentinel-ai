# Sentinel AI

## Project Vision

Sentinel AI is a **modular, local-first, privacy-first AI home security platform** that extends existing open-source surveillance software instead of replacing it.

Rather than rebuilding a Network Video Recorder (NVR), Sentinel AI leverages mature open-source projects for video ingestion, recording, object detection, and streaming, while focusing custom development on intelligent event interpretation, behavior analysis, automation, face recognition, and user experience.

The platform must run entirely on local infrastructure, continue operating without internet connectivity, scale gracefully across different hardware profiles, and remain maintainable for a solo developer through incremental delivery and a modular architecture.

---

# Goals

Primary goals

* Completely local operation
* No mandatory cloud services
* Privacy-first architecture
* Modular and replaceable components
* Event-driven architecture
* Hardware agnostic
* Open-source first
* Easy deployment
* Incremental development
* Long-term maintainability

---

# Non Goals

Sentinel AI is **not**

* another Frigate
* another Shinobi
* another Agent DVR
* a cloud surveillance platform
* a proprietary camera ecosystem
* vendor locked
* dependent on internet access

---

# Design Principles

## Local First

Recording, AI inference, playback, administration and automation must continue functioning without internet connectivity.

Internet access is required only for optional outbound services such as notifications and remote access.

---

## Privacy First

Video remains local.

AI remains local.

Cloud integrations are explicitly opt-in.

---

## Extend Instead of Replace

Sentinel AI builds on mature open-source software.

Avoid rebuilding solved problems.

---

## Modular

Every subsystem must be replaceable through well-defined interfaces.

---

## Configuration First

Behavior should be driven by configuration instead of hardcoded logic.

---

## Event Driven

Everything important is an event.

---

## Graceful Degradation

Hardware capabilities determine which features are enabled.

The platform adapts automatically.

---

# Core Architecture

```
Video Sources
      │
      ▼
 Frigate
(NVR Core)
      │
 MQTT + REST
      │
      ▼
 Event Ingest Service
      │
      ▼
 Event Store (PostgreSQL)
      │
 ┌──────────┬──────────┬──────────────┬─────────────┐
 │          │          │              │
 ▼          ▼          ▼              ▼
Behavior   Face      Notification   Analytics
Service   Provider     Service       Service
 │
 ▼
 Backend API
 │
 REST + WebSockets
 │
 Frontend
```

---

# Camera Support

Preferred

* PoE RTSP cameras

Supported

* ONVIF cameras
* WiFi RTSP cameras
* USB webcams
* Old Android phones running RTSP server applications
* Old iPhones where RTSP streaming is available

Shipped

* Doorbells (`doorbell` durable event kind end to end)
* PTZ cameras (ONVIF control plane: `POST /cameras/:id/ptz`, dashboard pad)
* Thermal cameras (`thermal` source type)

Internally every camera is treated as a Video Source.

---

# Hardware Profiles

## Development

Old laptop

Desktop

USB webcam

Single camera

---

## Budget

Raspberry Pi 5

1–2 cameras

Recording

Dashboard

Basic Frigate detection

Reduced AI capabilities

---

## Recommended

Intel N100 Mini PC

4–8 cameras

Behavior analysis

Notifications

Rule engine

---

## Performance

Intel i5/i7

Optional NVIDIA GPU

Optional Coral TPU

Face recognition

Future AI models

---

# Frigate Responsibilities

Frigate owns

* RTSP ingestion
* Camera management
* Recording
* Motion detection
* Object detection
* Object tracking
* Streaming (via go2rtc)
* Event publication

Sentinel AI consumes Frigate events rather than duplicating these capabilities.

---

# Sentinel AI Responsibilities

* Rule engine
* Behavior analysis
* Threat scoring
* Face management
* Face recognition provider abstraction
* Notifications
* Analytics
* Storage estimation
* Hardware detection
* Configuration
* Multi-site management
* User management
* Dashboard

---

# Face Recognition Strategy

Use a provider abstraction.

Default implementation

* Frigate native face recognition (when available and suitable)

Alternative implementations

* InsightFace
* ArcFace
* Future providers

The rest of the platform must remain provider-agnostic.

---

# AI Pipeline

```
Camera

↓

Frigate

↓

MQTT Events

↓

Event Store

↓

Behavior Analysis

↓

Face Provider

↓

Rule Engine

↓

Threat Scoring

↓

Notifications

↓

Dashboard
```

---

# Technology Stack

Frontend

Next.js

TypeScript

Backend

NestJS

AI Services

Python

FastAPI

Database

PostgreSQL

pgvector

Cache / Queue

Redis

BullMQ

Messaging

MQTT

Streaming

go2rtc

Containers

Docker Compose

Reverse Proxy

Traefik

Monitoring

Health Service

Optional Prometheus + Grafana

Optional Uptime Kuma

---

# Storage

Database

PostgreSQL

Face embeddings

pgvector

Event history

Partitioned tables

Retention jobs

Recordings

Managed by Frigate

Snapshots

Filesystem

Future object storage abstraction

---

# Redis Responsibilities

Redis is **not** the event bus.

Redis is used for

* caching
* BullMQ background jobs
* WebSocket fan-out
* rate limiting
* temporary state

MQTT remains the system event bus.

---

# Event Reliability

Ephemeral events

* Camera online
* CPU usage
* Memory usage

Durable events

* Person detected
* Rule matched
* Notification sent
* Face recognized
* Recording bookmarked

Durable events must be persisted before downstream processing.

---

# Live Streaming

Preferred

go2rtc

WebRTC

Fallback

MJPEG

---

# Notifications

Current

* Telegram
* Email
* Push notifications

Future

* SMS
* Discord
* Slack
* MQTT
* Home Assistant
* Webhooks

Notifications are optional outbound integrations.

Recording must never depend on them.

---

# Security

Authentication

JWT

Refresh Tokens

Future MFA

Passwords

Argon2id hashing

Authorization

RBAC (later milestone)

Secrets

Environment variables

Docker Secrets

Future Vault integration

Audit logging

Enabled

---

# Observability

Core

Health Service

Camera status

Storage

CPU

Memory

AI status

Optional

Prometheus

Grafana

Uptime Kuma

---

# Update Strategy

Development

Manual Docker Compose

Production

One-click update

Optional

Watchtower

Disabled by default

---

# MVP Roadmap

## Milestone 0

Foundation

* Frigate integration
* Camera onboarding
* Live streaming
* Recording
* Dashboard
* Health monitoring
* Docker deployment

---

## Milestone 1

Intelligence

* Rule engine
* Zones
* Notifications
* Event history
* Storage estimation

---

## Milestone 2

Behavior

* Standing detection
* Loitering
* Repeated crossings
* Threat scoring

---

## Milestone 3

Identity

* Face provider
* Enrollment
* Recognition
* Visitor history

---

## Milestone 4

Platform

* Multi-site
* RBAC
* MFA
* Plugin system
* Public API
* Integrations

---

# Testing Strategy

The project adopts a testing pyramid:

* **Unit tests:** Business logic, rule engine, configuration, utilities, authentication.
* **Integration tests:** Frigate integration, MQTT messaging, PostgreSQL, Redis, notifications, API endpoints.
* **End-to-end tests:** Camera onboarding, recording, playback, event generation, rule execution, notification delivery, face enrollment.
* **AI evaluation:** Precision/recall, false positives/negatives, loitering accuracy, standing detection accuracy, face recognition benchmarks under varying lighting.
* **Performance tests:** 1, 2, 4, and 8 camera scenarios; CPU, RAM, storage throughput, startup time, event latency.
* **Reliability tests:** Internet outage, camera disconnect, MQTT restart, database restart, disk-full scenarios, reboot recovery, power-loss recovery.
* **Security tests:** Authentication, authorization, session handling, rate limiting, password hashing verification, backup integrity.
* **Hardware validation:** Raspberry Pi, Intel N100, old desktop/laptop, GPU-equipped systems.
* **CI pipeline:** Linting, formatting, unit tests, integration tests, Docker image builds, API contract validation, and dependency vulnerability scanning on every pull request.

---

# ADRs to Create Immediately

1. **ADR-001** – Why Frigate is the NVR core.
2. **ADR-002** – Event-driven architecture using MQTT plus a durable event store.
3. **ADR-003** – Face recognition provider abstraction (Frigate-first, pluggable providers).
4. **ADR-004** – PostgreSQL + pgvector with partitioning instead of TimescaleDB (initially).
5. **ADR-005** – Hardware profiles and graceful feature degradation.
6. **ADR-006** – go2rtc/WebRTC as the default live-streaming solution.
7. **ADR-007** – Redis responsibilities (cache, queues, WebSocket fan-out).
8. **ADR-008** – Local-first philosophy and optional cloud integrations.

---

# Definition of Success

A successful Sentinel AI deployment should:

* Continue recording and detecting events during internet outages.
* Support at least 8 cameras on recommended hardware.
* Run on lower-end hardware with graceful feature degradation.
* Integrate with a mix of PoE cameras, Wi-Fi cameras, USB webcams, and repurposed smartphones.
* Build upon Frigate rather than duplicating its core functionality.
* Allow AI providers to be swapped without affecting business logic.
* Keep all critical processing local.
* Be installable with Docker Compose.
* Be maintainable by a solo developer through clear modular boundaries, concise living documentation, and incremental milestones.

---


```
sentinel-ai/
│
├── README.md                    # Project overview
│
├── docs/
│   ├── 00-project-charter.md
│   ├── 01-prd.md
│   ├── 02-srs.md
│   ├── 03-architecture.md
│   ├── 04-ai-design.md
│   ├── 05-data-model.md
│   ├── 06-api-spec.md
│   ├── 07-security.md
│   ├── 08-deployment.md
│   ├── 09-testing.md
│   ├── 10-roadmap.md
│   ├── adr/
│   │   ├── ADR-001-frigate.md
│   │   ├── ADR-002-event-driven.md
│   │   ├── ADR-003-face-provider.md
│   │   ├── ADR-004-storage.md
│   │   └── ADR-005-hardware-profiles.md
│   └── prompts/
│       ├── architect.md
│       ├── backend.md
│       ├── ai.md
│       ├── frontend.md
│       ├── devops.md
│       └── review.md
```