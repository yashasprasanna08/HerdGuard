/** Interactive Canvas GeoMap supporting Satellite/Terrain/Street layers (online tiles +
 * procedural offline agricultural fallback), cattle pins, trails with playback,
 * grazing heatmaps, and interactive polygon zone drawing.
 */

import {
  latLngToWorldPx,
  worldPxToLatLng,
  requestTileImage,
  buildGrazingHeatmapPoints,
} from "../services/mapService.js";
import { isEffectivelyOffline } from "../services/apiClient.js";

const STATUS_COLORS = {
  healthy: "#1E6B45",
  attention: "#C27803",
  alert: "#B42318",
  offline: "#64748B",
};

export class LiveMapController {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.farm = options.farm || { centerLat: 44.9182, centerLng: -123.1452 };
    this.cattle = options.cattle || [];
    this.zones = options.zones || [];
    this.selectedAnimalId = options.selectedAnimalId || null;
    this.layer = options.layer || "satellite";
    this.heatmapEnabled = Boolean(options.heatmapEnabled);
    this.trailPoints = options.trailPoints || [];
    this.playbackIndex = options.playbackIndex ?? -1;
    this.drawingMode = Boolean(options.drawingMode);
    this.draftPolygon = options.draftPolygon || [];
    this.onSelectAnimal = options.onSelectAnimal || null;
    this.onDraftChange = options.onDraftChange || null;
    this.onTileStatus = options.onTileStatus || null;

    this.centerLat = this.farm.centerLat;
    this.centerLng = this.farm.centerLng;
    this.zoom = options.zoom || 15.2;
    this.width = 640;
    this.height = 480;

    this._dragging = false;
    this._dragMoved = false;
    this._lastPtr = null;
    this._hoverLatLng = null;
    this._tilesLoadedAny = false;
    this._raf = null;

    this._bindEvents();
    this.resize();
    this.render();
  }

  setData(patch) {
    Object.assign(this, patch);
    if (patch.drawingMode !== undefined) {
      this.canvas.classList.toggle("drawing", this.drawingMode);
    }
    this.scheduleRender();
  }

  centerOn(lat, lng, zoom = null) {
    this.centerLat = lat;
    this.centerLng = lng;
    if (zoom !== null) this.zoom = zoom;
    this.scheduleRender();
  }

  fitHerd() {
    if (!this.cattle.length) {
      this.centerOn(this.farm.centerLat, this.farm.centerLng, 15.2);
      return;
    }
    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    for (const c of this.cattle) {
      minLat = Math.min(minLat, c.lat);
      maxLat = Math.max(maxLat, c.lat);
      minLng = Math.min(minLng, c.lng);
      maxLng = Math.max(maxLng, c.lng);
    }
    this.centerLat = (minLat + maxLat) / 2;
    this.centerLng = (minLng + maxLng) / 2;
    this.zoom = 15.0;
    this.scheduleRender();
  }

  zoomBy(delta) {
    this.zoom = Math.max(12.5, Math.min(18.5, this.zoom + delta));
    this.scheduleRender();
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    this.width = Math.max(260, Math.floor(rect.width));
    this.height = Math.max(320, Math.floor(rect.height));
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.scheduleRender();
  }

  project(lat, lng) {
    const centerWorld = latLngToWorldPx(this.centerLat, this.centerLng, this.zoom);
    const ptWorld = latLngToWorldPx(lat, lng, this.zoom);
    return {
      x: this.width / 2 + (ptWorld.x - centerWorld.x),
      y: this.height / 2 + (ptWorld.y - centerWorld.y),
    };
  }

  unproject(px, py) {
    const centerWorld = latLngToWorldPx(this.centerLat, this.centerLng, this.zoom);
    return worldPxToLatLng(
      centerWorld.x + (px - this.width / 2),
      centerWorld.y + (py - this.height / 2),
      this.zoom
    );
  }

  scheduleRender() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = null;
      this.render();
    });
  }

  _drawProceduralBase() {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    // Base fill by map style
    if (this.layer === "satellite") {
      ctx.fillStyle = "#2E4532";
      ctx.fillRect(0, 0, w, h);
    } else if (this.layer === "terrain") {
      ctx.fillStyle = "#EAE6D7";
      ctx.fillRect(0, 0, w, h);
    } else {
      ctx.fillStyle = "#F3EFE4";
      ctx.fillRect(0, 0, w, h);
    }

    const clat = this.farm.centerLat;
    const clng = this.farm.centerLng;

    // Pasture parcels (procedural agricultural context)
    const parcels = [
      { dlat: 0.0044, dlng: -0.0066, w: 0.0064, h: 0.0045, sat: "#38563B", ter: "#DCE5CC", str: "#E5ECD9" },
      { dlat: 0.0044, dlng: -0.0002, w: 0.0065, h: 0.0045, sat: "#41613F", ter: "#E4EAD2", str: "#EBF1E0" },
      { dlat: -0.0001, dlng: -0.0066, w: 0.0068, h: 0.0043, sat: "#334F37", ter: "#D7E1C8", str: "#E3EAD6" },
      { dlat: -0.0001, dlng: 0.0002, w: 0.0064, h: 0.0043, sat: "#486544", ter: "#E2E6CF", str: "#EAEFE1" },
    ];
    for (const p of parcels) {
      const tl = this.project(clat + p.dlat, clng + p.dlng);
      const br = this.project(clat + p.dlat - p.h, clng + p.dlng + p.w);
      ctx.fillStyle = this.layer === "satellite" ? p.sat : this.layer === "terrain" ? p.ter : p.str;
      ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
      ctx.strokeStyle = this.layer === "satellite" ? "rgba(255,255,255,0.12)" : "rgba(70,85,72,0.18)";
      ctx.lineWidth = 1;
      ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
    }

    // Terrain contour ellipses
    if (this.layer === "terrain") {
      ctx.strokeStyle = "rgba(130, 112, 82, 0.34)";
      ctx.lineWidth = 1.2;
      const hill = this.project(clat + 0.0022, clng - 0.0028);
      for (let r = 45; r <= 230; r += 36) {
        ctx.beginPath();
        ctx.ellipse(hill.x, hill.y, r * 1.4, r * 0.85, -0.25, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Timberline / tree clusters on NE corner
    const trees = [
      [0.0036, 0.0042], [0.0040, 0.0048], [0.0032, 0.0049],
      [0.0044, 0.0036], [0.0029, 0.0055], [-0.0022, 0.0048],
    ];
    for (const [dl, dg] of trees) {
      const pt = this.project(clat + dl, clng + dg);
      ctx.fillStyle = this.layer === "satellite" ? "rgba(21, 44, 26, 0.72)" : "rgba(56, 102, 65, 0.24)";
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 18, 0, Math.PI * 2);
      ctx.fill();
    }

    // Winding creek along SE keep-out ravine
    const creekPts = [
      [clat - 0.0005, clng + 0.0068],
      [clat - 0.0017, clng + 0.0051],
      [clat - 0.0026, clng + 0.0043],
      [clat - 0.0043, clng + 0.0036],
    ].map(([la, ln]) => this.project(la, ln));
    ctx.strokeStyle = this.layer === "satellite" ? "rgba(44, 114, 148, 0.78)" : "#5CA4C4";
    ctx.lineWidth = 9;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    creekPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();

    // Rural road (County Rd 14) on North/East boundary
    const roadPts = [
      [clat + 0.0055, clng - 0.008],
      [clat + 0.0057, clng + 0.0074],
      [clat - 0.005, clng + 0.0078],
    ].map(([la, ln]) => this.project(la, ln));
    ctx.strokeStyle = this.layer === "satellite" ? "rgba(186, 174, 152, 0.65)" : "#D8C9A8";
    ctx.lineWidth = 8;
    ctx.beginPath();
    roadPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    ctx.strokeStyle = this.layer === "satellite" ? "rgba(255,255,255,0.4)" : "#FFFFFF";
    ctx.lineWidth = 1.4;
    ctx.setLineDash([8, 8]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Barn / Milking Parlour marker
    const barn = this.project(clat - 0.0007, clng - 0.0008);
    ctx.fillStyle = "#7F3B27";
    ctx.fillRect(barn.x - 11, barn.y - 7, 22, 14);
    ctx.strokeStyle = "#FFFDF9";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(barn.x - 11, barn.y - 7, 22, 14);
    ctx.fillStyle = this.layer === "satellite" ? "#F7F5EE" : "#2D3A30";
    ctx.font = "600 11px system-ui, sans-serif";
    ctx.fillText("Main Barn & Parlour", barn.x + 15, barn.y + 4);

    // Subtle road label
    const roadLabel = this.project(clat + 0.0059, clng + 0.0018);
    ctx.fillStyle = this.layer === "satellite" ? "rgba(255,253,249,0.85)" : "#5C5344";
    ctx.font = "600 11px system-ui, sans-serif";
    ctx.fillText("County Rd 14", roadLabel.x, roadLabel.y - 5);
  }

  _drawOnlineTiles() {
    if (isEffectivelyOffline()) {
      this._tilesLoadedAny = false;
      return;
    }
    const z = Math.round(this.zoom);
    const tileZoomScale = Math.pow(2, this.zoom - z);
    const tileScreenSize = 256 * tileZoomScale;
    const centerWorld = latLngToWorldPx(this.centerLat, this.centerLng, z);
    const halfW = this.width / 2 / tileZoomScale;
    const halfH = this.height / 2 / tileZoomScale;

    const minTx = Math.floor((centerWorld.x - halfW) / 256);
    const maxTx = Math.floor((centerWorld.x + halfW) / 256);
    const minTy = Math.floor((centerWorld.y - halfH) / 256);
    const maxTy = Math.floor((centerWorld.y + halfH) / 256);

    let drewAny = false;
    for (let tx = minTx; tx <= maxTx; tx++) {
      for (let ty = minTy; ty <= maxTy; ty++) {
        const img = requestTileImage(this.layer, z, tx, ty, () => this.scheduleRender());
        if (img) {
          const sx = this.width / 2 + (tx * 256 - centerWorld.x) * tileZoomScale;
          const sy = this.height / 2 + (ty * 256 - centerWorld.y) * tileZoomScale;
          this.ctx.drawImage(img, sx, sy, tileScreenSize + 0.6, tileScreenSize + 0.6);
          drewAny = true;
        }
      }
    }
    this._tilesLoadedAny = drewAny;
    if (this.onTileStatus) this.onTileStatus(drewAny);
  }

  _drawZones() {
    const ctx = this.ctx;
    for (const z of this.zones) {
      if (!z.polygon || z.polygon.length < 3) continue;
      const pts = z.polygon.map(([la, ln]) => this.project(la, ln));
      ctx.save();
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();

      const alpha = z.active ? (z.zoneType === "keep_out" ? 0.24 : 0.16) : 0.08;
      ctx.fillStyle = this._hexWithAlpha(z.color || "#24553B", alpha);
      ctx.fill();

      ctx.lineWidth = z.active ? 2.5 : 1.6;
      ctx.strokeStyle = z.color || "#24553B";
      if (!z.active || z.zoneType === "scheduled_paddock") {
        ctx.setLineDash([8, 5]);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      // Zone name pill at centroid
      const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
      const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
      const label = z.name + (z.active ? "" : " (Paused)");
      ctx.font = "700 11px system-ui, sans-serif";
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = "rgba(255, 253, 249, 0.88)";
      this._roundRect(ctx, cx - tw / 2 - 7, cy - 10, tw + 14, 20, 6);
      ctx.fill();
      ctx.strokeStyle = z.color || "#24553B";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = "#142219";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, cx, cy);
      ctx.restore();
    }
  }

  _drawHeatmap() {
    if (!this.heatmapEnabled) return;
    const ctx = this.ctx;
    const heatPts = buildGrazingHeatmapPoints(this.cattle, this.farm);
    ctx.save();
    for (const p of heatPts) {
      const pt = this.project(p.lat, p.lng);
      const radius = p.weight < 0 ? 54 : 38;
      const grad = ctx.createRadialGradient(pt.x, pt.y, 2, pt.x, pt.y, radius);
      if (p.weight < 0) {
        // Underused pasture area (cool teal/sage)
        grad.addColorStop(0, "rgba(45, 138, 168, 0.44)");
        grad.addColorStop(1, "rgba(45, 138, 168, 0)");
      } else {
        // Heavily grazed pasture hotspot (warm amber-terracotta)
        grad.addColorStop(0, `rgba(198, 72, 28, ${0.34 * p.weight})`);
        grad.addColorStop(0.55, `rgba(230, 162, 32, ${0.22 * p.weight})`);
        grad.addColorStop(1, "rgba(230, 162, 32, 0)");
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawTrail() {
    if (!this.trailPoints || this.trailPoints.length < 2) return;
    const ctx = this.ctx;
    const pts = this.trailPoints.map((p) => this.project(p.lat, p.lng));
    const upto =
      this.playbackIndex >= 0 && this.playbackIndex < pts.length
        ? this.playbackIndex
        : pts.length - 1;

    ctx.save();
    // Full trail ghost line
    ctx.strokeStyle = "rgba(255, 253, 249, 0.5)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();

    // Active played trail segment
    ctx.strokeStyle = "#E69500";
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    for (let i = 0; i <= upto; i++) {
      if (i === 0) ctx.moveTo(pts[i].x, pts[i].y);
      else ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.stroke();

    // Waypoint dots
    for (let i = 0; i <= upto; i += Math.max(1, Math.floor(pts.length / 10))) {
      ctx.fillStyle = "#FFFDF9";
      ctx.beginPath();
      ctx.arc(pts[i].x, pts[i].y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#9A5B06";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Start marker
    ctx.fillStyle = "#1D5A6E";
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Playback head
    const head = pts[upto];
    ctx.fillStyle = "#E69500";
    ctx.beginPath();
    ctx.arc(head.x, head.y, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#11261B";
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.restore();
  }

  _drawDraftPolygon() {
    if (!this.drawingMode && !this.draftPolygon.length) return;
    const ctx = this.ctx;
    const pts = this.draftPolygon.map(([la, ln]) => this.project(la, ln));
    ctx.save();
    if (pts.length >= 2) {
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      if (this._hoverLatLng && this.drawingMode) {
        const hp = this.project(this._hoverLatLng.lat, this._hoverLatLng.lng);
        ctx.lineTo(hp.x, hp.y);
      }
      if (pts.length >= 3) {
        ctx.closePath();
        ctx.fillStyle = "rgba(36, 85, 59, 0.24)";
        ctx.fill();
      }
      ctx.strokeStyle = "#E6B450";
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    pts.forEach((p, idx) => {
      ctx.fillStyle = "#FFFDF9";
      ctx.beginPath();
      ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#1B3929";
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.fillStyle = "#1B3929";
      ctx.font = "700 9px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(idx + 1), p.x, p.y);
    });
    ctx.restore();
  }

  _drawCattlePins() {
    const ctx = this.ctx;
    // Draw unselected first, selected last on top
    const ordered = [...this.cattle].sort((a, b) =>
      a.id === this.selectedAnimalId ? 1 : b.id === this.selectedAnimalId ? -1 : 0
    );

    for (const cow of ordered) {
      const pt = this.project(cow.lat, cow.lng);
      if (pt.x < -40 || pt.x > this.width + 40 || pt.y < -40 || pt.y > this.height + 40) continue;
      const color = STATUS_COLORS[cow.status] || STATUS_COLORS.healthy;
      const selected = cow.id === this.selectedAnimalId;

      ctx.save();
      // Alert / Selected halo
      if (selected || cow.status === "alert") {
        ctx.fillStyle = selected ? "rgba(230, 180, 80, 0.42)" : "rgba(180, 35, 24, 0.26)";
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, selected ? 20 : 17, 0, Math.PI * 2);
        ctx.fill();
      }

      // Pin circle
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, selected ? 11.5 : 9.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#FFFDF9";
      ctx.lineWidth = selected ? 3 : 2.2;
      ctx.stroke();

      // Inner dot
      ctx.fillStyle = "#FFFDF9";
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 3, 0, Math.PI * 2);
      ctx.fill();

      // Ear-tag label pill
      const tag = selected ? `${cow.earTag} ${cow.name}` : cow.earTag;
      ctx.font = selected ? "800 11.5px system-ui, sans-serif" : "700 10.5px system-ui, sans-serif";
      const tw = ctx.measureText(tag).width;
      const pillY = pt.y + (selected ? 16 : 13);
      ctx.fillStyle = selected ? "#11261B" : "rgba(255, 253, 249, 0.94)";
      this._roundRect(ctx, pt.x - tw / 2 - 5, pillY, tw + 10, 17, 5);
      ctx.fill();
      ctx.strokeStyle = selected ? "#E6B450" : "rgba(20, 34, 25, 0.28)";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = selected ? "#FFFDF9" : "#142219";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(tag, pt.x, pillY + 8.5);
      ctx.restore();
    }
  }

  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(x, y, w, h, r);
      return;
    }
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  _hexWithAlpha(hex, alpha) {
    const clean = hex.replace("#", "");
    const r = parseInt(clean.slice(0, 2), 16) || 36;
    const g = parseInt(clean.slice(2, 4), 16) || 85;
    const b = parseInt(clean.slice(4, 6), 16) || 59;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  render() {
    this._drawProceduralBase();
    this._drawOnlineTiles();
    this._drawHeatmap();
    this._drawZones();
    this._drawTrail();
    this._drawDraftPolygon();
    this._drawCattlePins();
  }

  _hitTestAnimal(px, py) {
    let best = null;
    let bestDist = 24;
    for (const cow of this.cattle) {
      const pt = this.project(cow.lat, cow.lng);
      const dist = Math.hypot(pt.x - px, pt.y - py);
      if (dist < bestDist) {
        bestDist = dist;
        best = cow;
      }
    }
    return best;
  }

  _bindEvents() {
    const getPos = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    this._onPointerDown = (e) => {
      const pos = getPos(e);
      this._dragging = true;
      this._dragMoved = false;
      this._lastPtr = pos;
      try { this.canvas.setPointerCapture(e.pointerId); } catch {}
    };

    this._onPointerMove = (e) => {
      const pos = getPos(e);
      if (this.drawingMode) {
        this._hoverLatLng = this.unproject(pos.x, pos.y);
        this.scheduleRender();
      }
      if (!this._dragging || !this._lastPtr) return;
      const dx = pos.x - this._lastPtr.x;
      const dy = pos.y - this._lastPtr.y;
      if (Math.hypot(dx, dy) > 4) this._dragMoved = true;
      if (!this.drawingMode && this._dragMoved) {
        const centerWorld = latLngToWorldPx(this.centerLat, this.centerLng, this.zoom);
        const next = worldPxToLatLng(centerWorld.x - dx, centerWorld.y - dy, this.zoom);
        this.centerLat = next.lat;
        this.centerLng = next.lng;
        this._lastPtr = pos;
        this.scheduleRender();
      }
    };

    this._onPointerUp = (e) => {
      const pos = getPos(e);
      const wasClick = !this._dragMoved;
      this._dragging = false;
      this._lastPtr = null;
      if (!wasClick) return;

      if (this.drawingMode) {
        const ll = this.unproject(pos.x, pos.y);
        this.draftPolygon = [...this.draftPolygon, [ll.lat, ll.lng]];
        if (this.onDraftChange) this.onDraftChange(this.draftPolygon);
        this.scheduleRender();
        return;
      }

      const hit = this._hitTestAnimal(pos.x, pos.y);
      if (hit && this.onSelectAnimal) {
        this.selectedAnimalId = hit.id;
        this.scheduleRender();
        this.onSelectAnimal(hit);
      }
    };

    this._onWheel = (e) => {
      e.preventDefault();
      this.zoomBy(e.deltaY < 0 ? 0.35 : -0.35);
    };

    this._onResize = () => this.resize();

    this.canvas.addEventListener("pointerdown", this._onPointerDown);
    this.canvas.addEventListener("pointermove", this._onPointerMove);
    this.canvas.addEventListener("pointerup", this._onPointerUp);
    this.canvas.addEventListener("wheel", this._onWheel, { passive: false });
    window.addEventListener("resize", this._onResize);
  }

  destroy() {
    if (this._raf) cancelAnimationFrame(this._raf);
    this.canvas.removeEventListener("pointerdown", this._onPointerDown);
    this.canvas.removeEventListener("pointermove", this._onPointerMove);
    this.canvas.removeEventListener("pointerup", this._onPointerUp);
    this.canvas.removeEventListener("wheel", this._onWheel);
    window.removeEventListener("resize", this._onResize);
  }
}
