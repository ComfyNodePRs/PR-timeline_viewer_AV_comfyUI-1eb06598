import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

app.registerExtension({
    name: "Comfy.TimelineViewer",

    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== "TimelineViewer") return;

        const onExecuted = nodeType.prototype.onExecuted;

        nodeType.prototype.onExecuted = function (output) {
            onExecuted?.apply(this, arguments);
            if (!output?.videos?.length) return;

            const info       = output.videos[0];
            const frameRate  = info.frame_rate  ?? 24;
            const frameCount = info.frame_count ?? 0;
            const frameIn    = info.frame_in    ?? 0;
            const loop       = info.loop        ?? false;
            const waveform   = info.waveform    ?? [];
            const url        = api.apiURL(
                `/view?filename=${encodeURIComponent(info.filename)}&type=${info.type}&subfolder=`
            );

            // Si ya existe el widget, solo actualizamos su contenido
            if (this._tlContainer) {
                updatePlayer(this._tlContainer, url, frameRate, frameCount, frameIn, loop, waveform);
                this.setDirtyCanvas(true);
                return;
            }

            // Primera vez: crear el widget
            const container = document.createElement("div");
            this._tlContainer = container;

            this._tlWidget = this.addDOMWidget("tl_player", "div", container, {
                getValue() { return ""; },
                setValue() {},
            });

            updatePlayer(container, url, frameRate, frameCount, frameIn, loop, waveform);
            this.setDirtyCanvas(true);
        };

        const onWidgetChanged = nodeType.prototype.onWidgetChanged;
        nodeType.prototype.onWidgetChanged = function(name, value) {
            onWidgetChanged?.apply(this, arguments);
            if (name === "loop" && this._tlContainer?._videoRef) {
                this._tlContainer._videoRef.loop = value;
            }
        };
    }
});


function updatePlayer(container, videoUrl, frameRate, frameCount, frameIn, loop, waveformRaw) {
    // Limpiar contenido anterior completamente
    container.innerHTML = "";

    const waveformData = waveformRaw.length > 0 ? waveformRaw : null;

    /* ── Vídeo ── */
    const video = document.createElement("video");
    video.src     = videoUrl;
    video.loop    = loop;
    video.preload = "auto";
    video.style.cssText = "width:100%; display:block; border-radius:4px; background:#000;";

    // Guardar referencia para loop reactivo
    container._videoRef = video;

    /* ── Barra de controles ── */
    const bar = document.createElement("div");
    bar.style.cssText = `
        display:grid;
        grid-template-columns: auto 1fr auto;
        align-items:center;
        gap:8px;
        margin-top:6px;
    `;

    const playBtn = document.createElement("button");
    playBtn.textContent = "▶";
    playBtn.style.cssText = `
        background:#333; color:#fff; border:1px solid #555;
        border-radius:4px; padding:3px 10px; cursor:pointer; font-size:13px;
    `;

    const infoLbl = document.createElement("span");
    infoLbl.style.cssText = `
        color:#aaa; font-size:11px;
        overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
        min-width:0;
    `;
    infoLbl.textContent = `F: ${frameIn} / ${frameCount + frameIn}`;

    const timeLbl = document.createElement("span");
    timeLbl.style.cssText = "color:#666; font-size:11px; white-space:nowrap;";
    timeLbl.textContent   = `${frameRate}fps`;

    bar.append(playBtn, infoLbl, timeLbl);

    /* ── Canvas del timeline ── */
    const canvas = document.createElement("canvas");
    canvas.height = 56;
    canvas.style.cssText = `
        width:100%; display:block; margin-top:6px;
        cursor:crosshair; border-radius:4px; border:1px solid #2a2a2a;
    `;

    /* ── Dibujar ── */
    function draw(currentFrame) {
        const W = canvas.clientWidth || 500;
        if (canvas.width !== W) canvas.width = W;
        const ctx = canvas.getContext("2d");
        const H   = canvas.height;

        ctx.fillStyle = "#1a1a1a";
        ctx.fillRect(0, 0, W, H);

        // Waveform
        if (waveformData) {
            const waveH = H * 0.40;
            const midY  = H * 0.60;
            ctx.fillStyle = "rgba(80,160,255,0.30)";
            const barW = W / waveformData.length;
            waveformData.forEach((v, i) => {
                const x = i * barW;
                const h = v * waveH;
                ctx.fillRect(x, midY - h, barW + 0.5, h * 2);
            });
        }

        // Ticks
        let major = 1;
        if      (frameCount > 2000) major = 200;
        else if (frameCount > 1000) major = 100;
        else if (frameCount > 500)  major = 50;
        else if (frameCount > 200)  major = 20;
        else if (frameCount > 100)  major = 10;
        else if (frameCount > 50)   major = 5;

        ctx.font         = "9px monospace";
        ctx.textAlign    = "center";
        ctx.textBaseline = "top";

        for (let f = 0; f <= frameCount; f++) {
            const x = (f / (frameCount || 1)) * W;
            if (f % major === 0) {
                ctx.strokeStyle = "#555";
                ctx.lineWidth   = 1;
                ctx.beginPath();
                ctx.moveTo(x, H - 18);
                ctx.lineTo(x, H);
                ctx.stroke();
                ctx.fillStyle = "#777";
                ctx.fillText(f + frameIn, x, 2);
            } else {
                ctx.strokeStyle = "#2e2e2e";
                ctx.lineWidth   = 1;
                ctx.beginPath();
                ctx.moveTo(x, H - 8);
                ctx.lineTo(x, H);
                ctx.stroke();
            }
        }

        // Progreso
        const ratio = frameCount > 0 ? currentFrame / frameCount : 0;
        ctx.fillStyle = "rgba(255,140,0,0.10)";
        ctx.fillRect(0, 0, ratio * W, H);

        // Cabezal
        const px = ratio * W;
        ctx.strokeStyle = "#ff8c00";
        ctx.lineWidth   = 2;
        ctx.beginPath();
        ctx.moveTo(px, 0);
        ctx.lineTo(px, H);
        ctx.stroke();

        // Diamante
        ctx.fillStyle = "#ff8c00";
        ctx.beginPath();
        ctx.moveTo(px,     H - 4);
        ctx.lineTo(px - 5, H - 16);
        ctx.lineTo(px + 5, H - 16);
        ctx.closePath();
        ctx.fill();
    }

    /* ── Update UI ── */
    function update() {
        const cur = (video.currentTime || 0) * frameRate;
        const dur = video.duration || 0;
        const gf  = Math.floor(cur) + frameIn;
        infoLbl.textContent = `F: ${gf} / ${frameCount + frameIn}`;
        timeLbl.textContent = `${frameRate}fps  ${video.currentTime.toFixed(2)}s / ${dur.toFixed(2)}s`;
        draw(cur);
    }

    video.addEventListener("timeupdate",     update);
    video.addEventListener("loadedmetadata", () => draw(0));

    /* ── Play/Pause ── */
    playBtn.addEventListener("click", () => {
        if (video.paused) { video.play();  playBtn.textContent = "⏸"; }
        else              { video.pause(); playBtn.textContent = "▶"; }
    });
    video.addEventListener("ended", () => { playBtn.textContent = "▶"; });

    /* ── Scrubbing ── */
    let scrubbing = false;

    function seekAt(clientX) {
        const rect  = canvas.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        if (video.duration) video.currentTime = ratio * video.duration;
    }

    canvas.addEventListener("mousedown", e => {
        scrubbing = true;
        video.pause();
        playBtn.textContent = "▶";
        seekAt(e.clientX);
    });
    canvas.addEventListener("mousemove",  e => { if (scrubbing) seekAt(e.clientX); });
    canvas.addEventListener("mouseup",    () => scrubbing = false);
    canvas.addEventListener("mouseleave", () => scrubbing = false);
    window.addEventListener("mouseup",    () => scrubbing = false);

    setTimeout(() => draw(0), 100);

    container.style.cssText = `
        width:100%; background:#111; border-radius:6px;
        padding:8px; box-sizing:border-box; font-family:monospace;
        user-select:none;
    `;
    container.append(video, bar, canvas);
}
