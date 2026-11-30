'use strict';
const { EventEmitter } = require('node:events');

function runtimeUrl(input) {
    const url = new URL(input);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        throw new Error('Runtime URL must be HTTP(S), without credentials, query or fragment');
    }
    return url.href.replace(/\/+$/, '');
}

class HaClient extends EventEmitter {
    constructor(url, token, { Socket = WebSocket, timeout = 20000 } = {}) {
        super();
        this.url = runtimeUrl(url);
        this.token = token;
        this.Socket = Socket;
        this.timeout = timeout;
        this.pending = new Map();
        this.nextId = 0;
        this.authenticated = false;
    }
    async connect() {
        if (this.socket) throw new Error('Client already started');
        const ws = this.socket = new this.Socket(this.url.replace(/^http/, 'ws') + '/api/websocket');
        return new Promise((resolve, reject) => {
            let settled = false;
            const finish = (error, result) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                error ? reject(error) : resolve(result);
            };
            const timer = setTimeout(() => { finish(new Error('Authentication timeout')); this.close(); }, this.timeout);
            ws.addEventListener('message', event => {
                try {
                    const msg = JSON.parse(event.data);
                    if (msg.type === 'auth_required' && !this.authenticated) {
                        ws.send(JSON.stringify({type:'auth', access_token:this.token}));
                    } else if (msg.type === 'auth_ok') {
                        this.authenticated = true;
                        finish(null, msg.ha_version || '');
                    } else if (msg.type === 'auth_invalid') {
                        finish(new Error('Authentication rejected')); this.close();
                    } else if (msg.type === 'result') {
                        const p = this.pending.get(msg.id);
                        if (p) {
                            this.pending.delete(msg.id); clearTimeout(p.timer);
                            msg.success ? p.resolve(msg.result) : p.reject(new Error('HA command failed: ' + (msg.error?.code || 'unknown')));
                        }
                    } else if (msg.type === 'event' && this.authenticated) {
                        this.emit('event', msg.event);
                    }
                } catch { this.close(); }
            });
            ws.addEventListener('error', () => { finish(new Error('WebSocket connection error')); this.close(); });
            ws.addEventListener('close', () => {
                finish(new Error('WebSocket closed'));
                this.authenticated = false;
                this.rejectPending();
                this.emit('disconnected');
            });
        });
    }
    request(command) {
        if (!this.authenticated || this.socket?.readyState !== 1) return Promise.reject(new Error('Runtime disconnected'));
        const id = ++this.nextId;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('HA command timeout')); }, this.timeout);
            this.pending.set(id, {resolve,reject,timer});
            try { this.socket.send(JSON.stringify({...command,id})); }
            catch { clearTimeout(timer); this.pending.delete(id); reject(new Error('WebSocket send failed')); }
        });
    }
    async catalog() {
        const response = await fetch(this.url + '/api/config/config_entries/flow_handlers?type=integration', {
            headers: {Authorization:'Bearer ' + this.token}, signal: AbortSignal.timeout(this.timeout), redirect:'error',
        });
        if (!response.ok) throw new Error('Catalog request failed: HTTP ' + response.status);
        const data = await response.json();
        if (!Array.isArray(data) || !data.every(x => typeof x === 'string')) throw new Error('Unexpected catalog format');
        return data.sort();
    }
    rejectPending() {
        for (const p of this.pending.values()) {clearTimeout(p.timer); p.reject(new Error('Runtime disconnected'));}
        this.pending.clear();
    }
    close() {
        this.authenticated = false;
        this.rejectPending();
        if (this.socket && this.socket.readyState < 2) this.socket.close();
    }
}
module.exports = { HaClient, runtimeUrl };
