const byId = id => document.getElementById(id);
const pane = byId("tab-icn10");

if (pane && ["/demo", "/demo/"].includes(location.pathname)) {
    byId("icn10Nav").hidden = true;
} else if (pane) {
    setupViewer();
}

function setupViewer() {
    const layout = {floorId: null, solo: false, exploded: false, opacity: 0.65};
    const state = {model: null, scene: null, scenePromise: null, loading: null, visible: false, stale: true,
        selection: {}, request: 0, focusRequest: 0, graphicsUnavailable: false};
    const labels = {critical: "긴급·장애", warning: "주의·점검", normal: "완료·정상", neutral: "미분류"};
    const rank = {critical: 0, warning: 1, normal: 2, neutral: 3};
    const kinds = {network: "네트워크·케이블", memory: "RAM·메모리", power: "전원·설비",
        disk: "HDD·저장장치", media: "와이핑·폐기", anomaly: "이상 징후", operation: "업무 기록"};
    const mode = () => Boolean(globalThis.workspaceAi?.isMock);
    const input = byId("icn10ChatInput");
    const log = byId("icn10ChatLog");
    const floorList = byId("icn10Floors");
    const rackList = byId("icn10Racks");

    function issuesFor({floorId, rackId, zoneId} = state.selection) {
        return (state.model?.issues || []).filter(item => {
            if (rackId) return item.rackId === rackId;
            if (zoneId) return item.zoneId === zoneId;
            return !floorId || item.floorId === floorId;
        }).sort((a, b) => rank[a.severity] - rank[b.severity]);
    }

    function detailRow(container, name, value) {
        if (!value) return;
        const key = document.createElement("dt");
        key.textContent = name;
        const text = document.createElement("dd");
        text.textContent = value;
        container.append(key, text);
    }

    function renderSelection() {
        if (!state.model) return;
        const {floorId, rackId, zoneId, issueId} = state.selection;
        const floor = state.model.floors.find(item => item.id === floorId);
        const zone = floor?.zones.find(item => item.id === zoneId);
        const issues = issuesFor();
        const issue = issues.find(item => item.id === issueId);
        byId("icn10Selection").textContent = rackId ? floor.number + "층 · " + rackId
            : zone ? floor.number + "층 · " + zone.name : floor ? floor.number + "층 · " + floor.name : "문제 위치";
        const active = issues.filter(item => item.severity === "critical" || item.severity === "warning");
        byId("icn10Summary").textContent = issues.length
            ? "연결 기록 " + issues.length + "건 · 미해결 " + active.length + "건"
            : rackId || floorId ? "이 위치에 연결된 업무 기록이 없습니다." : "위치가 연결된 업무 기록이 없습니다.";
        const zones = byId("icn10Zones");
        zones.replaceChildren();
        if (floor && !rackId && !zoneId) {
            for (const room of floor.zones) {
                const button = document.createElement("button");
                button.type = "button";
                button.className = "btn-sample";
                button.textContent = room.name;
                button.addEventListener("click", () => select({floorId, zoneId: room.id}));
                zones.append(button);
            }
        }
        const issueList = byId("icn10Issues");
        issueList.replaceChildren();
        const displayed = issues.slice(0, 35);
        if (issue && !displayed.includes(issue)) displayed.unshift(issue);
        for (const item of displayed) {
            const entry = document.createElement("li");
            const control = document.createElement("button");
            control.type = "button";
            control.className = "icn10-issue-button";
            control.dataset.severity = item.severity;
            control.setAttribute("aria-pressed", String(item.id === issueId));
            const location = item.rackId || item.zoneId || item.floorId;
            control.textContent = [location, item.label, item.context.ticketId, item.status].filter(Boolean).join(" · ");
            control.addEventListener("click", () => select(item));
            entry.append(control);
            issueList.append(entry);
        }

        const detail = byId("icn10IssueDetail");
        detail.replaceChildren();
        if (issue) {
            detailRow(detail, "상태", labels[issue.severity] + " / " + issue.status);
            detailRow(detail, "유형", kinds[issue.category]);
            detailRow(detail, "서버", issue.context.serverId);
            detailRow(detail, "티켓", issue.context.ticketId);
            detailRow(detail, "시리얼", issue.context.serialNumber);
            if (rackId && issue.context.rackId !== rackId) detailRow(detail, "기록의 랙 ID", issue.context.rackId);
        }
        const note = byId("icn10Handover");
        note.textContent = issue?.followUp ? "인계 노트\n" + issue.followUp : "";
        note.hidden = !note.textContent;
        byId("icn10AddNote").disabled = !issue?.context.ticketId;
        rackList.value = rackId || "";
    }

    function renderControls() {
        for (const button of floorList.children) {
            button.setAttribute("aria-pressed", String(button.dataset.floor === (layout.floorId || "")));
        }
        byId("icn10Solo").disabled = !layout.floorId;
        byId("icn10Solo").checked = layout.solo;
    }

    function setControls(model) {
        floorList.replaceChildren();
        rackList.replaceChildren(new Option("랙으로 이동", ""));
        const options = [{id: "", number: 0, name: "전체"}, ...model.floors];
        for (const floor of options) {
            const button = document.createElement("button");
            button.type = "button";
            button.dataset.floor = floor.id;
            button.textContent = floor.number ? floor.number + "층" : "전체 층";
            button.setAttribute("aria-label", floor.number ? floor.number + "층 " + floor.name : "전체 층");
            button.addEventListener("click", () => select({floorId: floor.id || null}));
            floorList.append(button);
            for (const rack of floor.racks || []) rackList.append(new Option(floor.number + "층 · " + rack.id, rack.id));
        }
    }

    function select(target, {keepFloorMode = true, move = true} = {}) {
        if (!state.model) return;
        let {floorId, rackId, zoneId, issueId} = target;
        if (!issueId && target.context) issueId = target.id;
        if (rackId) {
            const floor = state.model.floors.find(item => item.racks.some(rack => rack.id === rackId));
            if (!floor) return;
            floorId = floor.id;
            zoneId = floor.racks.find(item => item.id === rackId).zoneId;
        } else if (floorId && !state.model.floors.some(item => item.id === floorId)) {
            return;
        }
        layout.floorId = floorId || null;
        if (!keepFloorMode || !floorId) layout.solo = false;
        if (rackId && !issueId) issueId = issuesFor({rackId})[0]?.id;
        state.selection = {floorId, rackId, zoneId, issueId};
        state.scene?.setLayout(layout);
        state.scene?.setSelection(state.selection);
        if (move) state.scene?.focus(state.selection);
        renderControls();
        renderSelection();
    }

    function caption() {
        if (!state.model) return;
        const unmapped = state.model.unmappedCount;
        let text = unmapped ? "가상 배치에 연결할 위치가 없는 미해결 기록 " + unmapped + "건" : "랙을 선택하거나 드래그하여 회전";
        if (state.graphicsUnavailable) text = "3D 렌더링을 사용할 수 없습니다. 층·랙 목록과 업무 기록을 이용하세요.";
        byId("icn10Status").textContent = text;
    }

    function applyMockLogs(model) {
        if (!model.sample) return model;
        const logs = globalThis.workspaceAi?.modelMockLogs() || [];
        return {...model, issues: model.issues.map(item => {
            const row = logs.find(log => log.ticket_no === item.context.ticketId);
            if (!row) return item;
            const severity = row.status === "완료" ? "normal"
                : item.severity === "critical" && row.status === "미완료" ? "critical" : "warning";
            return {...item, status: row.status, severity, followUp: row.follow_up};
        })};
    }

    async function initScene(model) {
        if (!state.scenePromise) {
            state.scenePromise = import("/icn10-scene.js").then(({Icn10Scene}) => {
                state.scene = new Icn10Scene(byId("icn10Canvas"), byId("icn10Pins"), target => select(target));
                state.scene.build(model);
            }).catch(() => {
                state.graphicsUnavailable = true;
                byId("icn10Canvas").tabIndex = -1;
                byId("icn10Canvas").setAttribute("aria-hidden", "true");
                for (const id of ["icn10ZoomIn", "icn10ZoomOut", "icn10Reset", "icn10Exploded", "icn10Opacity"]) {
                    byId(id).disabled = true;
                }
            });
        }
        return state.scenePromise;
    }

    function load(force = false) {
        const sample = mode();
        if (state.loading?.sample === sample) return state.loading.promise;
        if (!force && !state.stale && state.model?.sample === sample) return Promise.resolve(true);
        const token = ++state.request;
        const promise = (async () => {
            if (!state.model) byId("icn10Status").textContent = "층별 모델을 불러오는 중…";
            try {
                const response = await requestApi("/api/icn10/model" + (sample ? "?sample=1" : ""));
                if (!response.ok) throw new Error();
                const model = await response.json();
                if (token !== state.request || sample !== mode()) return false;
                const initialize = !state.model;
                state.model = applyMockLogs(model);
                state.stale = false;
                byId("icn10DataMode").textContent = sample ? "가상 예시 기록" : "워크스페이스 기록";
                byId("icn10DataMode").dataset.sample = String(sample);
                if (initialize) setControls(model);
                await initScene(model);
                if (token !== state.request || sample !== mode()) return false;
                state.scene?.setIssues(state.model.issues);
                const selectedIssue = state.model.issues.find(item => item.id === state.selection.issueId);
                if (state.selection.issueId && !selectedIssue) state.selection.issueId = undefined;
                select(state.selection, {move: initialize});
                state.scene?.setVisible(state.visible);
                caption();
                return true;
            } catch {
                if (token === state.request) byId("icn10Status").textContent = "모델을 불러오지 못했습니다. 기록 새로고침을 눌러 주세요.";
                return false;
            } finally {
                if (token === state.request) state.loading = null;
            }
        })();
        state.loading = {sample, promise};
        return promise;
    }

    function show() {
        if (!pane.classList.contains("active")) switchTab("tab-icn10", byId("icn10Nav"));
    }

    function modelContext() {
        const issue = state.model?.issues.find(item => item.id === state.selection.issueId);
        return {view: "icn10", ...(layout.floorId ? {floorId: layout.floorId} : {}),
            ...(state.selection.rackId ? {rackId: state.selection.rackId} : {}), ...issue?.context};
    }

    byId("icn10Solo").addEventListener("change", event => {
        layout.solo = event.target.checked;
        state.scene?.setLayout(layout);
    });
    byId("icn10Exploded").addEventListener("change", event => {
        layout.exploded = event.target.checked;
        state.scene?.setLayout(layout);
        state.scene?.focus(state.selection);
    });
    byId("icn10Opacity").addEventListener("input", event => {
        layout.opacity = Number(event.target.value) / 100;
        state.scene?.setLayout(layout);
    });
    rackList.addEventListener("change", () => select(rackList.value ? {rackId: rackList.value} : {floorId: layout.floorId}));
    byId("icn10ZoomIn").addEventListener("click", () => state.scene?.zoom(0.84));
    byId("icn10ZoomOut").addEventListener("click", () => state.scene?.zoom(1.19));
    byId("icn10Reset").addEventListener("click", () => select({}, {keepFloorMode: false}));
    byId("icn10Refresh").addEventListener("click", () => load(true));
    byId("icn10AddNote").addEventListener("click", () => {
        input.value = "인계 노트 추가: ";
        input.focus();
    });
    byId("icn10ChatForm").addEventListener("submit", event => {
        event.preventDefault();
        globalThis.workspaceAi?.sendFromModel(input, log, modelContext());
    });

    globalThis.icn10Viewer = {
        setVisible(visible) {
            state.visible = visible;
            state.scene?.setVisible(visible);
            if (visible) load();
        },
        refresh(reset = false) {
            state.stale = true;
            if (reset) {
                state.request++;
                state.loading = null;
                state.model = null;
                state.selection = {};
                layout.floorId = null;
                layout.solo = false;
                state.scene?.setIssues([]);
                state.scene?.setLayout(layout);
                state.scene?.setSelection({});
                state.scene?.reset();
                rackList.value = "";
                for (const id of ["icn10Issues", "icn10IssueDetail", "icn10Handover", "icn10ChatLog", "icn10Zones"]) {
                    byId(id).replaceChildren();
                }
                byId("icn10Handover").hidden = true;
                byId("icn10Summary").textContent = "";
                byId("icn10AddNote").disabled = true;
                input.value = "";
            }
            if (state.visible) load(true);
        },
        async focus(action) {
            const request = ++state.focusRequest;
            show();
            if (!await load(true) || request !== state.focusRequest) return;
            select(action);
        }
    };
    if (pane.classList.contains("active")) globalThis.icn10Viewer.setVisible(true);
}
