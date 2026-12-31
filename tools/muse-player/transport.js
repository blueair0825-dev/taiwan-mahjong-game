'use strict';
/* 傳輸層：真實連線用 MQTT（跟遊戲同一個公開 broker），本機測試用假匯流排（跟 tests/ 的假 MQTT 同一套 /pub /sub）。
   介面：publish(topic, obj, qos)、subscribe(topic, qos)、on('connect'|'message'|'close')、connected、drop(ms) 模擬斷線、close() */
const http = require('http'), https = require('https');
const { EventEmitter } = require('events');

class MqttTransport extends EventEmitter {
  constructor(broker, clientId) {
    super();
    this.connected = false; this.subs = new Map(); this.manualDropUntil = 0;
    const mqtt = require('mqtt');
    const opts = {
      clientId: 'catmj-' + clientId + '-' + Math.random().toString(36).slice(2, 6),
      clean: true, reconnectPeriod: 2000, connectTimeout: 10000, keepalive: 30, queueQoSZero: false
    };
    // Muse 的 VM 對外要走 https_proxy 通道，直連 wss 會被擋（TLS wrong version）
    const proxy = process.env.https_proxy || process.env.HTTPS_PROXY;
    if (proxy && /^wss:/.test(broker)) {
      try { opts.wsOptions = { agent: new (require('https-proxy-agent').HttpsProxyAgent)(proxy) }; } catch (e) {}
    }
    this.client = mqtt.connect(broker, opts);
    this.client.on('connect', () => {
      if (Date.now() < this.manualDropUntil) { this.client.end(true); return; }
      this.connected = true;
      for (const [t, q] of this.subs) this.client.subscribe(t, { qos: q });
      this.emit('connect');
    });
    this.client.on('message', (topic, payload) => {
      let msg; try { msg = JSON.parse(payload.toString()); } catch (e) { return; }
      this.emit('message', topic, msg);
    });
    const off = () => { if (this.connected) { this.connected = false; this.emit('close'); } };
    this.client.on('close', off); this.client.on('offline', off);
    this.client.on('error', () => {});
  }
  subscribe(topic, qos) { this.subs.set(topic, qos == null ? 1 : qos); if (this.connected) this.client.subscribe(topic, { qos: this.subs.get(topic) }); }
  publish(topic, obj, qos) {
    if (!this.connected) return false;
    this.client.publish(topic, JSON.stringify(obj), { qos: qos == null ? 1 : qos });
    return true;
  }
  drop(ms) { // 測試用：真的斷線，ms 後重連
    this.manualDropUntil = Date.now() + ms;
    this.connected = false; this.emit('close');
    this.client.end(true, () => setTimeout(() => { this.manualDropUntil = 0; this.client.reconnect(); }, ms));
  }
  close() { try { this.client.end(true); } catch (e) {} }
}

/* 假匯流排：POST /pub [[topic, 字串]]、GET /sub 是 SSE。訂閱在本機過濾，跟測試手機一樣 */
class FakeBusTransport extends EventEmitter {
  constructor(base) {
    super();
    this.base = base.replace(/\/$/, ''); this.connected = false; this.subs = new Set();
    this.closed = false; this.dropUntil = 0; this.req = null;
    this.connect();
  }
  connect() {
    if (this.closed) return;
    const wait = this.dropUntil - Date.now();
    if (wait > 0) { setTimeout(() => this.connect(), wait); return; }
    const lib = this.base.startsWith('https') ? https : http;
    this.req = lib.get(this.base + '/sub', res => {
      let buf = '';
      this.connected = true; this.emit('connect');
      res.setEncoding('utf8');
      res.on('data', d => {
        buf += d; let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const line = block.split('\n').find(l => l.startsWith('data: '));
          if (!line) continue;
          let arr; try { arr = JSON.parse(line.slice(6)); } catch (e) { continue; }
          for (const [topic, payload] of arr) {
            if (!this.subs.has(topic)) continue;
            let msg; try { msg = JSON.parse(payload); } catch (e) { continue; }
            this.emit('message', topic, msg);
          }
        }
      });
      res.on('end', () => this.reconnect());
      res.on('error', () => this.reconnect());
    });
    this.req.on('error', () => this.reconnect());
  }
  reconnect() {
    if (this.closed || this.reconnecting) return;
    this.reconnecting = true;
    if (this.connected) { this.connected = false; this.emit('close'); }
    setTimeout(() => { this.reconnecting = false; this.connect(); }, 800);
  }
  subscribe(topic) { this.subs.add(topic); }
  publish(topic, obj) {
    if (!this.connected) return false;
    const body = JSON.stringify([[topic, JSON.stringify(obj)]]);
    const lib = this.base.startsWith('https') ? https : http;
    const req = lib.request(this.base + '/pub', { method: 'POST', headers: { 'content-length': Buffer.byteLength(body) } }, res => res.resume());
    req.on('error', () => {}); req.end(body);
    return true;
  }
  drop(ms) {
    this.dropUntil = Date.now() + ms;
    if (this.connected) { this.connected = false; this.emit('close'); }
    if (this.req) this.req.destroy();
    setTimeout(() => this.connect(), ms + 50);
  }
  close() { this.closed = true; if (this.req) this.req.destroy(); }
}
module.exports = { MqttTransport, FakeBusTransport };
