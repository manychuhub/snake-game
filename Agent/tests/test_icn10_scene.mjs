import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";

const asModule = text => "data:text/javascript;base64," + Buffer.from(text).toString("base64");
const readAsset = name => readFile(new URL("../static/" + name, import.meta.url), "utf8");
const vendor = await import(asModule(await readAsset("vendor/three-r160.min.js")));

class HeadlessRenderer {
    setPixelRatio() {}
    setSize() {}
    render(scene, camera) {
        scene.updateMatrixWorld();
        camera.updateMatrixWorld();
    }
}

const THREE = {...vendor, WebGLRenderer: HeadlessRenderer};
globalThis.icn10TestThree = THREE;
const source = (await readAsset("icn10-scene.js")).replace(
    'import * as THREE from "/vendor/three-r160.min.js";', "const THREE = globalThis.icn10TestThree;");
const sceneModule = await import(asModule(source));
const {Icn10Scene, layerHeight, layerOpacity} = sceneModule;

class Element {
    constructor() {
        this.children = [];
        this.dataset = {};
        this.style = {};
        this.clientWidth = 800;
        this.clientHeight = 480;
    }

    addEventListener() {}
    setAttribute() {}
    append(child) {
        child.parent = this;
        this.children.push(child);
    }

    remove() {
        this.parent.children = this.parent.children.filter(child => child !== this);
    }

    getBoundingClientRect() {
        return {left: 0, top: 0, width: this.clientWidth, height: this.clientHeight};
    }
}

test("the exploded gap, opacity, and solo visibility use the selected floor", () => {
    assert.equal(layerHeight(1, true), 0);
    assert.ok(layerHeight(4, true) > layerHeight(4, false));
    assert.equal(layerOpacity("F1", "F2", true, 0.65), 0);
    assert.ok(layerOpacity("F1", "F2", false, 0.65) < layerOpacity("F2", "F2", false, 0.65));
    assert.ok(layerOpacity("F2", "F2", false, 0.2) < layerOpacity("F2", "F2", false, 1));
});

test("the procedural scene highlights a fault and raycasts to its server", () => {
    globalThis.devicePixelRatio = 1;
    globalThis.matchMedia = () => ({matches: true});
    globalThis.requestAnimationFrame = () => 1;
    globalThis.document = {createElement: () => new Element()};
    const canvas = new Element();
    const pins = new Element();
    const picked = [];
    const viewer = new Icn10Scene(canvas, pins, target => picked.push(target));
    const floors = [
        {id: "F1", number: 1, name: "시설", racks: [], zones: []},
        {id: "F2", number: 2, name: "가상 데이터 홀",
            racks: [{id: "B-12", x: -2, z: -1, zoneId: "B-H1"}],
            zones: [{id: "B-H1", kind: "hall", x: -2, z: -1, width: 7, depth: 5}]}
    ];
    const issue = {id: "work:12", floorId: "F2", rackId: "B-12", zoneId: "B-H1", severity: "critical",
        label: "링크 장애", context: {serverId: "SRV-12"}};
    viewer.build({floors});
    viewer.setIssues([issue]);
    viewer.setLayout({floorId: "F2", solo: true, exploded: true, opacity: 0.65});
    viewer.setSelection({floorId: "F2", rackId: "B-12", issueId: issue.id});
    viewer.focus({floorId: "F2", rackId: "B-12"});
    viewer.draw(0);
    assert.equal(viewer.layers.get("F1").group.visible, false);
    assert.equal(viewer.layers.get("F2").group.position.y, 7.4);
    assert.equal(viewer.racks.get("B-12").mesh.material.color.getHex(), 0xfc5464);
    assert.equal(viewer.pinList[0].button.hidden, false);
    assert.equal(viewer.serverMeshes.length, 1);
    const point = viewer.serverMeshes[0].getWorldPosition(new THREE.Vector3()).project(viewer.camera);
    viewer.pick({clientX: (point.x + 1) * canvas.clientWidth / 2,
        clientY: (1 - point.y) * canvas.clientHeight / 2});
    assert.deepEqual(picked, [issue]);
    viewer.setIssues([{...issue, severity: "normal"}]);
    assert.equal(viewer.pinList.length, 0);
    assert.equal(viewer.racks.get("B-12").mesh.material.color.getHex(), 0x4addad);
});
