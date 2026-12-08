import * as THREE from "/vendor/three-r160.min.js";

const severity = {critical: 0xfc5464, warning: 0xf4aa62, normal: 0x4addad, neutral: 0x7299af};
const roomColors = {hall: 0x276485, plant: 0x367f7b, corridor: 0x38516a, support: 0x34465f};
const ranked = {critical: 0, warning: 1, normal: 2, neutral: 3};
const issueRank = (a, b) => ranked[a.severity] - ranked[b.severity];

export function layerHeight(number, exploded) {
    return (number - 1) * (exploded ? 7.4 : 4.25);
}

export function layerOpacity(floorId, selected, solo, amount) {
    if (!selected) return Math.min(0.76, amount);
    if (floorId === selected) return 0.42 + amount * 0.58;
    return solo ? 0 : amount * 0.24;
}

export class Icn10Scene {
    constructor(canvas, pins, onPick) {
        this.canvas = canvas;
        this.pins = pins;
        this.onPick = onPick;
        this.scene = new THREE.Scene();
        this.renderer = new THREE.WebGLRenderer({canvas, antialias: true, alpha: true});
        this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
        this.camera = new THREE.PerspectiveCamera(39, 1, 0.2, 160);
        this.scene.add(new THREE.HemisphereLight(0xc5e7ff, 0x506078, 2.35));
        const key = new THREE.DirectionalLight(0xb8ddff, 2.35);
        key.position.set(-12, 28, 16);
        this.scene.add(key);
        this.geometry = new THREE.BoxGeometry(1, 1, 1);
        this.edges = new THREE.EdgesGeometry(this.geometry);
        this.ringGeometry = new THREE.RingGeometry(0.78, 0.88, 40);
        this.building = new THREE.Group();
        this.scene.add(this.building);
        this.layers = new Map();
        this.racks = new Map();
        this.rooms = new Map();
        this.pickers = [];
        this.pinList = [];
        this.floorPins = [];
        this.serverMeshes = [];
        this.selectionRing = new THREE.Mesh(this.ringGeometry, new THREE.MeshBasicMaterial({
            color: 0x73d2eb, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide
        }));
        this.selectionRing.rotation.x = -Math.PI / 2;
        this.selectionRing.scale.setScalar(1.48);
        this.issues = [];
        this.layout = {floorId: null, exploded: false, solo: false, opacity: 0.65};
        this.selection = {};
        this.orbit = {azimuth: 0.7, elevation: 0.55, distance: 58};
        this.goal = {...this.orbit};
        this.target = new THREE.Vector3(0, 6, 0);
        this.goalTarget = this.target.clone();
        this.point = new THREE.Vector3();
        this.ray = new THREE.Raycaster();
        this.reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
        this.frame = null;
        this.width = this.height = 0;
        this.bindControls();
    }

    box(layer, x, y, z, width, height, depth, color, alpha, edgeColor) {
        const material = new THREE.MeshStandardMaterial({color, roughness: 0.85, transparent: true,
            opacity: alpha, depthWrite: false});
        const mesh = new THREE.Mesh(this.geometry, material);
        mesh.position.set(x, y, z);
        mesh.scale.set(width, height, depth);
        layer.group.add(mesh);
        layer.materials.push({material, alpha});
        if (edgeColor) {
            const lines = new THREE.LineSegments(this.edges, new THREE.LineBasicMaterial({
                color: edgeColor, transparent: true, opacity: 0.48, depthWrite: false
            }));
            mesh.add(lines);
            layer.materials.push({material: lines.material, alpha: 0.48});
        }
        return mesh;
    }

    build(model) {
        for (const floor of model.floors) {
            const layer = {floor, group: new THREE.Group(), materials: []};
            layer.group.position.y = layerHeight(floor.number, false);
            this.layers.set(floor.id, layer);
            this.building.add(layer.group);
            const label = document.createElement("button");
            label.type = "button";
            label.className = "icn10-floor-pin";
            label.textContent = floor.id;
            label.setAttribute("aria-label", floor.number + "층 " + floor.name);
            label.addEventListener("click", () => this.onPick({floorId: floor.id}));
            this.pins.append(label);
            this.floorPins.push({layer, button: label, marker: {x: 15.9, z: 8.4}, raised: 0.25});
            this.box(layer, 0, -0.25, 0.8, 32.8, 0.43, 18, 0x395b74, 0.55, 0x8ab7ce);
            this.box(layer, 0, 0.03, -7.8, 31.6, 0.08, 0.08, 0x62abc0, 0.9);
            this.box(layer, -15.85, 0.03, 0.6, 0.08, 0.08, 16.7, 0x62abc0, 0.9);
            this.box(layer, 15.85, 0.03, 0.6, 0.08, 0.08, 16.7, 0x62abc0, 0.9);
            for (const room of floor.zones) {
                const mesh = this.box(layer, room.x, 0.09, room.z, room.width, 0.12, room.depth,
                    roomColors[room.kind], 0.58, 0x6a96aa);
                this.rooms.set(room.id, {layer, mesh, room, key: room.id, color: roomColors[room.kind]});
                if (room.kind === "hall" || room.kind === "plant") {
                    this.box(layer, room.x, 0.75, room.z - room.depth / 2, room.width, 1.3, 0.1, 0x2e6c83, 0.26, 0x6095ab);
                    this.box(layer, room.x + room.width / 2, 0.62, room.z, 0.1, 1.04, room.depth, 0x2e6c83, 0.23);
                }
                if (room.kind === "plant") {
                    for (let i = -1; i <= 1; i++) {
                        this.box(layer, room.x + i * 1.7, 0.8, room.z - 1.4, 1.22, 1.35, 2.5, 0x4b9295, 0.76, 0x80bfbe);
                        this.box(layer, room.x + i * 1.7, 0.45, room.z + 1.5, 1.25, 0.62, 1.4, 0x4b9295, 0.62, 0x80bfbe);
                    }
                }
            }
            for (const rack of floor.racks) {
                const mesh = this.box(layer, rack.x, 0.9, rack.z, 1.03, 1.6, 1.38, 0x416a84, 0.92, 0x76a3b9);
                const cap = this.box(layer, rack.x, 1.74, rack.z, 0.97, 0.075, 1.3, 0x5e9bb4, 0.9);
                this.box(layer, rack.x, 0.64, rack.z + 0.705, 0.72, 0.82, 0.12, 0x192e46, 0.8);
                const entry = {mesh, cap, layer, rack, key: rack.id};
                mesh.userData.selection = {floorId: floor.id, rackId: rack.id, zoneId: rack.zoneId};
                this.racks.set(rack.id, entry);
                this.pickers.push(mesh);
            }
            for (const [x, z] of [[-16, -7.7], [16, -7.7], [-16, 9.2], [16, 9.2]]) {
                this.box(layer, x, 1.15, z, 0.23, 2.45, 0.23, 0x638195, 0.74, 0x729db4);
            }
        }
        this.reset();
    }

    setIssues(issues) {
        const activePickers = this.pickers.filter(mesh => !mesh.userData.issueRoom);
        this.pickers = activePickers;
        for (const pin of this.pinList) {
            pin.button.remove();
            pin.ring.removeFromParent();
            pin.ring.material.dispose();
        }
        this.pinList = [];
        this.issues = issues;

        const byPosition = new Map();
        for (const issue of issues) {
            const id = issue.rackId ?? issue.zoneId ?? issue.floorId;
            if (!byPosition.has(id)) byPosition.set(id, []);
            byPosition.get(id).push(issue);
        }
        for (const [id, entry] of this.racks) {
            const first = byPosition.get(id)?.sort(issueRank)[0];
            entry.mesh.material.color.setHex(first ? severity[first.severity] : 0x416a84);
            entry.mesh.material.emissive.setHex(first ? severity[first.severity] : 0);
            entry.mesh.material.emissiveIntensity = first ? 0.26 : 0;
            entry.cap.material.color.setHex(first ? severity[first.severity] : 0x5e9bb4);
        }
        for (const [id, entry] of this.rooms) {
            const first = byPosition.get(id)?.sort(issueRank)[0];
            entry.mesh.material.color.setHex(first ? severity[first.severity] : entry.color);
            if (first) {
                entry.mesh.userData.issueRoom = true;
                entry.mesh.userData.selection = first;
                this.pickers.push(entry.mesh);
            }
        }
        for (const [id, group] of byPosition) {
            const first = group.sort(issueRank)[0];
            if (!["critical", "warning"].includes(first.severity)) continue;
            const marker = this.racks.get(id)?.rack ?? this.rooms.get(id)?.room ?? {x: -12, z: 6};
            const layer = this.layers.get(first.floorId);
            if (!layer) continue;
            const button = document.createElement("button");
            button.type = "button";
            button.className = "icn10-pin";
            button.dataset.severity = first.severity;
            button.textContent = group.length > 1 ? id + " · " + group.length : id;
            button.setAttribute("aria-label", id + " " + first.label);
            button.addEventListener("click", () => this.onPick(first));
            this.pins.append(button);
            const ring = new THREE.Mesh(this.ringGeometry, new THREE.MeshBasicMaterial({
                color: severity[first.severity], transparent: true, opacity: 0.9, depthWrite: false,
                side: THREE.DoubleSide
            }));
            ring.position.set(marker.x, 0.24, marker.z);
            ring.rotation.x = -Math.PI / 2;
            layer.group.add(ring);
            this.pinList.push({layer, button, marker, ring, raised: first.rackId ? 2.25 : 0.9});
        }
        this.updateServers();
    }

    setLayout(layout) {
        this.layout = layout;
    }

    setSelection(selection) {
        this.selection = selection;
        this.selectionRing.removeFromParent();
        const entry = this.racks.get(selection.rackId) || this.rooms.get(selection.zoneId);
        if (entry) {
            const point = entry.rack || entry.room;
            this.selectionRing.position.set(point.x, 0.3, point.z);
            entry.layer.group.add(this.selectionRing);
        }
        this.updateServers();
    }

    updateServers() {
        for (const mesh of this.serverMeshes) {
            mesh.removeFromParent();
            mesh.material.dispose();
        }
        this.serverMeshes = [];
        const entry = this.racks.get(this.selection.rackId);
        if (!entry) return;
        const servers = new Map();
        const selectedIssue = this.issues.find(issue => issue.id === this.selection.issueId);
        const issues = this.issues.filter(issue => issue.rackId === this.selection.rackId).sort(issueRank);
        if (selectedIssue) issues.unshift(selectedIssue);
        for (const issue of issues) {
            const id = issue.context.serverId;
            if (id && !servers.has(id)) servers.set(id, issue);
            if (servers.size === 5) break;
        }
        let i = 0;
        for (const issue of servers.values()) {
            const mesh = new THREE.Mesh(this.geometry, new THREE.MeshStandardMaterial({
                color: severity[issue.severity], emissive: severity[issue.severity], emissiveIntensity: 0.43,
                roughness: 0.6
            }));
            mesh.position.set(entry.rack.x, 0.44 + i++ * 0.24, entry.rack.z + 0.84);
            mesh.scale.set(0.91, 0.175, 0.32);
            mesh.userData.selection = issue;
            entry.layer.group.add(mesh);
            this.serverMeshes.push(mesh);
        }
    }

    focus({floorId, rackId, zoneId}) {
        if (!floorId) return this.reset();
        const layer = this.layers.get(floorId);
        if (!layer) return;
        const point = this.racks.get(rackId)?.rack ?? this.rooms.get(zoneId)?.room;
        this.goalTarget.set(point?.x ?? 0, layerHeight(layer.floor.number, this.layout.exploded) + 0.6, point?.z ?? 0);
        this.goal.distance = rackId ? 18 : zoneId ? 24 : 46;
    }

    reset() {
        this.goalTarget.set(0, this.layout.exploded ? 10.9 : 6.2, 0);
        this.goal = {azimuth: 0.7, elevation: 0.54, distance: this.layout.exploded ? 70 : 58};
    }

    zoom(factor) {
        this.goal.distance = THREE.MathUtils.clamp(this.goal.distance * factor, 9, 92);
    }

    bindControls() {
        const canvas = this.canvas;
        let drag = null;
        canvas.addEventListener("pointerdown", event => {
            if (!event.isPrimary || event.button !== 0) return;
            drag = {id: event.pointerId, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY};
            canvas.setPointerCapture(event.pointerId);
        });
        canvas.addEventListener("pointermove", event => {
            if (drag?.id !== event.pointerId) return;
            this.goal.azimuth -= (event.clientX - drag.x) * 0.008;
            this.goal.elevation = THREE.MathUtils.clamp(this.goal.elevation + (event.clientY - drag.y) * 0.007, 0.15, 1.31);
            drag.x = event.clientX;
            drag.y = event.clientY;
        });
        canvas.addEventListener("pointercancel", () => { drag = null; });
        canvas.addEventListener("pointerup", event => {
            if (drag?.id !== event.pointerId) return;
            if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) this.pick(event);
            drag = null;
        });
        canvas.addEventListener("wheel", event => {
            event.preventDefault();
            this.zoom(event.deltaY < 0 ? 0.9 : 1.1);
        }, {passive: false});
        canvas.addEventListener("keydown", event => {
            const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "=", "-", "Home"];
            if (!keys.includes(event.key)) return;
            event.preventDefault();
            if (event.key === "Home") this.reset();
            if (event.key === "+" || event.key === "=") this.zoom(0.86);
            if (event.key === "-") this.zoom(1.15);
            if (event.key === "ArrowLeft") this.goal.azimuth -= 0.14;
            if (event.key === "ArrowRight") this.goal.azimuth += 0.14;
            if (event.key === "ArrowUp") this.goal.elevation = Math.min(1.31, this.goal.elevation + 0.12);
            if (event.key === "ArrowDown") this.goal.elevation = Math.max(0.15, this.goal.elevation - 0.12);
        });
    }

    pick(event) {
        const rect = this.canvas.getBoundingClientRect();
        this.ray.setFromCamera(new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1,
            1 - (event.clientY - rect.top) / rect.height * 2), this.camera);
        const meshes = [...this.serverMeshes, ...this.pickers].filter(mesh => mesh.parent?.visible);
        const hits = this.ray.intersectObjects(meshes, false);
        const selectedFloor = this.layout.floorId;
        const hit = (selectedFloor && hits.find(item => item.object.userData.selection.floorId === selectedFloor)) || hits[0];
        if (hit) this.onPick(hit.object.userData.selection);
    }

    setVisible(visible) {
        if (!visible && this.frame !== null) {
            cancelAnimationFrame(this.frame);
            this.frame = null;
        }
        if (visible && this.frame === null) this.frame = requestAnimationFrame(time => this.draw(time));
    }

    draw(time) {
        this.frame = requestAnimationFrame(next => this.draw(next));
        const width = this.canvas.clientWidth;
        const height = this.canvas.clientHeight;
        if (!width || !height) return;
        if (this.width !== width || this.height !== height) {
            this.width = width;
            this.height = height;
            this.renderer.setSize(width, height, false);
            this.camera.aspect = width / height;
            this.camera.updateProjectionMatrix();
        }
        const ease = this.reduceMotion ? 1 : 0.12;
        for (const key of Object.keys(this.orbit)) this.orbit[key] = THREE.MathUtils.lerp(this.orbit[key], this.goal[key], ease);
        this.target.lerp(this.goalTarget, ease);
        const {distance, azimuth, elevation} = this.orbit;
        const radius = distance * Math.max(1, 0.96 / this.camera.aspect);
        this.camera.position.set(Math.sin(azimuth) * Math.cos(elevation) * radius,
            Math.sin(elevation) * radius, Math.cos(azimuth) * Math.cos(elevation) * radius).add(this.target);
        this.camera.lookAt(this.target);

        for (const [floorId, layer] of this.layers) {
            const alpha = layerOpacity(floorId, this.layout.floorId, this.layout.solo, this.layout.opacity);
            layer.group.visible = alpha > 0;
            layer.group.position.y = THREE.MathUtils.lerp(layer.group.position.y,
                layerHeight(layer.floor.number, this.layout.exploded), ease);
            for (const item of layer.materials) item.material.opacity = item.alpha * alpha;
        }
        const beat = this.reduceMotion ? 0.5 : (1 + Math.sin(time / 235)) / 2;
        for (const pin of this.pinList) {
            pin.ring.scale.setScalar(0.92 + beat * 0.55);
            pin.ring.material.opacity = (0.42 + beat * 0.48) *
                layerOpacity(pin.layer.floor.id, this.layout.floorId, this.layout.solo, 1);
        }
        this.renderer.render(this.scene, this.camera);
        for (const pin of [...this.floorPins, ...this.pinList]) {
            this.point.set(pin.marker.x, pin.layer.group.position.y + pin.raised, pin.marker.z).project(this.camera);
            const visible = pin.layer.group.visible && this.point.z > -1 && this.point.z < 1 &&
                Math.abs(this.point.x) < 0.93 && Math.abs(this.point.y) < 0.89;
            pin.button.hidden = !visible;
            if (visible) {
                pin.button.style.left = ((this.point.x + 1) * width / 2) + "px";
                pin.button.style.top = ((1 - this.point.y) * height / 2) + "px";
            }
        }
    }
}
