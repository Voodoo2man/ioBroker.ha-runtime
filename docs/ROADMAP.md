# Development roadmap

## Architecture decision

Use a real Home Assistant Container as a sidecar. A Python shim would duplicate Home Assistant's integration framework and rapidly become incompatible. Do not translate arbitrary Python source into TypeScript. Map runtime semantics instead. Keep adapter and runtime deployment separate; no privileged Docker access inside the adapter.

## Phase 1: proof of concept (implemented; live validation pending)

- Dedicated container compose definition, isolated config, pinned release selection.
- WebSocket authentication, initial snapshot, event subscription, reconnect, quality flags.
- Generic entity mapping plus selected typed services.
- Optional catalog of config-flow handler domains via the HA frontend backend API.
- Admin JSON configuration; read-only by default.
- Unit tests without physical devices.

Acceptance: deploy on a clean Linux test host; connect an ioBroker instance; configure one local integration (e.g. MQTT or a supported device) and one cloud integration; verify entity creation, update, write feedback, restart, invalid token, offline state, renamed/removed entities and runtime restart. Record HA, Node.js, js-controller and Admin versions. Test large state inventories and repeated disconnects. No release before these checks.

## Phase 2: full integration manager

- Introduce a dedicated Admin navigation tab with runtime status, catalog search, installed/discovered integrations, integration details, compatibility status and links to official documentation.
- Read entity/device/config-entry registries and group by integration and device while keeping stable entity IDs; retain aliases on rename where a registry ID is available.
- Build a versioned API wrapper for config-flow endpoints. Implement forms for standard selectors, validation errors, menus and multi-step flows; support progress, confirmation, abort, OAuth and external UI fallback. Never return tokens or raw secret-bearing config entries to browsers or ioBroker states. Enforce administrator ACL for configuration changes.
- Dedicated deployment helper (outside the adapter) or narrowly scoped privileged runtime manager with fixed commands and authenticated IPC. Explicit user consent for installation, updates, stop/start; no unrestricted Docker socket or shell API. Keep this optional for remote installations.
- Health monitoring, ping/heartbeat, jitter, bounded queues, observability, backup/restore and tested rollback.
- Migrate prototype JS to TypeScript; use official adapter scaffolding and apply repository AGENTS.md once available; add CI, package and integration tests, translations, docs and repo checker before release.

## Phase 3: extend compatibility

- Per-domain mappings for additional HA entities and features (light color temperature and RGB, climate presets, multi-zone and dual setpoints, media, vacuum, alarms with explicit safety handling, etc.).
- Map device metadata and standardized units/roles; avoid breaking existing state IDs.
- Network discovery, Bluetooth and hardware support only with explicit permissions.
- Optional HACS/custom integrations after source verification, license review and explicit approval. Never automatically execute arbitrary untrusted downloads.
- Publish a tested compatibility matrix. Track each integration's minimum/maximum tested HA version and supported entities, configuration method and missing capabilities.
