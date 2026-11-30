# ioBroker.ha-runtime

Experimental adapter for running original Home Assistant integrations in a dedicated Home Assistant Container and exposing their entities in ioBroker. No Python-to-JavaScript translation and no AI at runtime.

**Status: 0.0.1 proof of concept.** The current implementation provides the bridge and a reproducible sidecar deployment, not automatic installation or a complete integration-store UI. It is not published on npm and has not been tested against live ioBroker or Home Assistant instances.

## Architecture

```text
ioBroker.ha-runtime (Node.js 22+)
    | HA WebSocket API: snapshot, state_changed, call_service
    | HA HTTP API: optional integration catalog
Home Assistant Container (dedicated configuration and port)
    | original Python integration code and dependencies
Devices / cloud services / local network
```

Home Assistant executes the original integrations. The adapter performs the live translation of entity states and selected service calls into ioBroker objects and states. The runtime does not need to be the user's existing Home Assistant installation. This version can also connect to an existing HA instance, but a dedicated one is recommended.

## Quick start (Linux, Docker Compose v2)

1. Copy the `runtime/` directory outside the ioBroker installation tree into a permanent, private directory (e.g. `~/iobroker-ha-runtime`). Protect the directory from other users; HA stores sensitive credentials there. Do not deploy it over an existing Home Assistant configuration.
2. In that directory, copy `.env.example` to `.env` and set `HA_VERSION` to an exact available Home Assistant Container release tag for your CPU architecture. This prototype does not assert a tested HA release. Start the runtime:

   ```sh
   cp .env.example .env
   # Edit .env and set HA_VERSION to a concrete release tag.
   chmod 700 .
   docker compose config --quiet
   docker compose up -d
   docker compose logs -f
   ```

   This uses host networking on Linux for discovery. The dedicated HA HTTP interface binds to `127.0.0.1:8124`, avoiding the usual 8123 port. For a remote Linux server, reach onboarding via an SSH local forward:

   ```sh
   ssh -L 8124:127.0.0.1:8124 user@your-server
   ```

3. Open `http://127.0.0.1:8124`, complete HA onboarding, then add an integration in Settings → Devices & services. Generate a long-lived access token in the HA user profile. Use a dedicated HA user with the minimum permissions needed; the optional catalog requires administrator privileges. Do not expose the HA interface to the internet.
4. Install the adapter from a local package or a Git repository in a test ioBroker environment. For an unpacked source directory on a development machine with npm access:

   ```sh
   npm install
   npm run check
   npm test
   npm pack
   ```

   On the ioBroker host, copy the generated archive to an accessible location and install it using the ioBroker custom adapter installation mechanism (local npm archive or Git URL, depending on admin/controller version). Create an instance if needed. For a Git checkout, push to your own repository first and use its URL in Admin's custom install dialog.
5. In the ioBroker instance configuration, enter the runtime URL (`http://127.0.0.1:8124` if ioBroker runs on the same Linux host, outside a container), token and optionally a comma-separated entity domain filter such as `sensor,switch,light`. Start the instance. Writes are disabled by default; enable them only if needed.

For a containerized ioBroker or remote runtime, loopback will not reach the other network namespace. Use an explicitly secured private network or reverse proxy with HTTPS and configure HA's bind address and proxy settings accordingly. The supplied host-network compose configuration is not intended for Docker Desktop on macOS. No Docker socket, root privileges or automatic privileged container is granted to ioBroker. USB/Bluetooth/D-Bus access must be evaluated and granted separately if an integration needs it.

## Generated objects

```text
ha-runtime.0
├── info
│   ├── connection
│   ├── version
│   ├── entityCount
│   └── catalog
└── entities
    ├── sensor
    │   └── temperature
    │       ├── available
    │       ├── state
    │       ├── attributes
    │       └── value
    └── light
        └── living_room
            ├── available
            ├── state
            ├── attributes
            ├── on
            └── brightness
```

All valid entity domains are exposed as state/availability/attributes; dedicated typed mappings are implemented for sensors, binary sensors, switches, fans (on/off), lights (on/off and supported brightness), climate (single temperature and HVAC mode), covers, numbers, selects, buttons, scenes and selected input helpers. Unknown domains are read-only. Attributes are stored as JSON; review their contents and restrict ioBroker access as needed. Entity domains are not integration domains. The optional catalog lists config-flow handlers, not installed integrations or verified compatibility.

The adapter subscribes to state changes, fetches a snapshot, reconciles buffered events, validates write types and bounds, and reconnects with exponential backoff. On loss of connection, values become stale and availability becomes false. Removed entities are retained and marked unavailable so existing scripts and visualizations do not silently lose references. An acknowledged requested value is never fabricated: the adapter uses the last observed state until an HA event confirms the change.

## Security and updates

- The access token is configured via an encrypted native setting and must never be committed. Use TLS if communicating across hosts. The default deployment binds to loopback.
- Allow writes only on trusted ioBroker installations. HA users and ioBroker ACLs must be configured deliberately; arbitrary HA services are not exposed.
- Third-party integrations run code with the runtime's privileges. Install trusted integrations only. Isolation is not a guarantee against malicious code, particularly with host networking.
- Do not automatically track the `stable` image. Back up the full runtime directory (including hidden `.storage` data) before updates. Rollback may require restoring both the previous image and the pre-update configuration snapshot. Keep backups private.
- Some integrations rely on Home Assistant OS apps, external services, Bluetooth, network discovery, USB, OAuth, additional ports or other prerequisites. No universal compatibility claim is made.

## Roadmap

See [docs/ROADMAP.md](docs/ROADMAP.md). First priority: live end-to-end tests, integration catalog UI and configuration flows. The current version uses the original Home Assistant UI for integration configuration and Docker Compose for runtime lifecycle. It is therefore not yet a fully self-managing substitute for installing Home Assistant.

## References

- [Home Assistant Container installation](https://www.home-assistant.io/installation/linux/)
- [Home Assistant WebSocket API](https://developers.home-assistant.io/docs/api/websocket/)
- [Home Assistant configuration flows](https://developers.home-assistant.io/docs/config_entries_config_flow_handler/)
- [HA frontend config flow API implementation](https://github.com/home-assistant/frontend/blob/dev/src/data/config_flow.ts) (internal API, not a compatibility contract)

This project is not affiliated with Home Assistant or ioBroker. Third-party integrations remain governed by their own licenses.
