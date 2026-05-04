"use strict";

const SEOUL = [37.5665, 126.978];
const ROUTE_ENDPOINT = "https://routing.openstreetmap.de/routed-bike/route/v1/bike";
const NOMINATIM_ENDPOINT = "https://nominatim.openstreetmap.org/search";
const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

const state = {
  start: null,
  end: null,
  pickMode: "start",
  routeData: null,
  routeLayer: null,
  routeBounds: null,
  cycleLayer: null,
  cycleLayerLoadedFor: "",
  markers: {
    start: null,
    end: null,
  },
};

const els = {
  startInput: document.querySelector("#startInput"),
  endInput: document.querySelector("#endInput"),
  startResults: document.querySelector("#startResults"),
  endResults: document.querySelector("#endResults"),
  searchStartButton: document.querySelector("#searchStartButton"),
  searchEndButton: document.querySelector("#searchEndButton"),
  pickStartButton: document.querySelector("#pickStartButton"),
  pickEndButton: document.querySelector("#pickEndButton"),
  useLocationButton: document.querySelector("#useLocationButton"),
  locateButton: document.querySelector("#locateButton"),
  fitButton: document.querySelector("#fitButton"),
  clearButton: document.querySelector("#clearButton"),
  routeButton: document.querySelector("#routeButton"),
  downloadGpxButton: document.querySelector("#downloadGpxButton"),
  copySummaryButton: document.querySelector("#copySummaryButton"),
  cycleLayerToggle: document.querySelector("#cycleLayerToggle"),
  distanceValue: document.querySelector("#distanceValue"),
  durationValue: document.querySelector("#durationValue"),
  statusValue: document.querySelector("#statusValue"),
  stepCount: document.querySelector("#stepCount"),
  directionsList: document.querySelector("#directionsList"),
  mapHint: document.querySelector("#mapHint"),
};

const map = L.map("map", {
  zoomControl: false,
}).setView(SEOUL, 12);

L.control.zoom({ position: "bottomright" }).addTo(map);

L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);

const routePane = map.createPane("routePane");
routePane.style.zIndex = 430;
const cyclePane = map.createPane("cyclePane");
cyclePane.style.zIndex = 420;

requestAnimationFrame(() => map.invalidateSize());
let resizeTimer = 0;
window.addEventListener("resize", () => {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => map.invalidateSize(), 120);
});

setPickMode("start");

map.on("click", (event) => {
  const label = state.pickMode === "start" ? "지도 선택 출발지" : "지도 선택 도착지";
  setPoint(state.pickMode, event.latlng, label);
});

els.searchStartButton.addEventListener("click", () => searchPlace("start"));
els.searchEndButton.addEventListener("click", () => searchPlace("end"));
els.startInput.addEventListener("keydown", (event) => runSearchOnEnter(event, "start"));
els.endInput.addEventListener("keydown", (event) => runSearchOnEnter(event, "end"));
els.pickStartButton.addEventListener("click", () => setPickMode("start"));
els.pickEndButton.addEventListener("click", () => setPickMode("end"));
els.useLocationButton.addEventListener("click", () => useCurrentLocation());
els.locateButton.addEventListener("click", () => useCurrentLocation());
els.routeButton.addEventListener("click", () => buildRoute());
els.fitButton.addEventListener("click", () => fitToRouteOrMarkers());
els.clearButton.addEventListener("click", () => clearRoute());
els.downloadGpxButton.addEventListener("click", () => downloadGpx());
els.copySummaryButton.addEventListener("click", () => copySummary());
els.cycleLayerToggle.addEventListener("change", () => toggleCycleLayer());

function runSearchOnEnter(event, type) {
  if (event.key === "Enter") {
    event.preventDefault();
    searchPlace(type);
  }
}

function setPickMode(mode) {
  state.pickMode = mode;
  els.pickStartButton.classList.toggle("active", mode === "start");
  els.pickEndButton.classList.toggle("active", mode === "end");
  els.mapHint.textContent =
    mode === "start"
      ? "지도에서 출발 지점을 누르세요. 도착지를 고르려면 도착 선택을 누르면 됩니다."
      : "지도에서 도착 지점을 누르세요. 출발지를 고르려면 출발 선택을 누르면 됩니다.";
}

function setPoint(type, latlng, label) {
  const point = {
    lat: Number(latlng.lat),
    lng: Number(latlng.lng),
    label,
  };
  state[type] = point;

  if (state.markers[type]) {
    state.markers[type].setLatLng([point.lat, point.lng]).bindPopup(label);
  } else {
    state.markers[type] = L.marker([point.lat, point.lng], {
      icon: createPointIcon(type),
      draggable: true,
      title: label,
    })
      .addTo(map)
      .bindPopup(label);

    state.markers[type].on("dragend", (event) => {
      const moved = event.target.getLatLng();
      setPoint(type, moved, state[type].label);
    });
  }

  if (state.routeData) {
    clearRoute();
  }

  const input = type === "start" ? els.startInput : els.endInput;
  input.value = label;
  updateRouteStatus();
  clearSearchResults(type);

  if (state.start && state.end) {
    fitToRouteOrMarkers();
  } else {
    map.panTo([point.lat, point.lng]);
  }

  setPickMode(type === "start" ? "end" : "start");
}

function createPointIcon(type) {
  const letter = type === "start" ? "S" : "E";
  const className = type === "start" ? "start-marker" : "end-marker";
  return L.divIcon({
    html: `<span class="${className}">${letter}</span>`,
    className: "",
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });
}

async function searchPlace(type) {
  const input = type === "start" ? els.startInput : els.endInput;
  const resultsBox = type === "start" ? els.startResults : els.endResults;
  const query = input.value.trim();

  if (!query) {
    showInlineMessage(resultsBox, "검색할 장소를 입력해 주세요.");
    return;
  }

  showInlineMessage(resultsBox, "검색 중입니다.");

  const url = new URL(NOMINATIM_ENDPOINT);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("q", query);
  url.searchParams.set("limit", "5");
  url.searchParams.set("accept-language", "ko");
  url.searchParams.set("addressdetails", "1");

  try {
    const response = await fetch(url.toString(), {
      headers: {
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error(`검색 서비스 응답 오류: ${response.status}`);
    }

    const places = await response.json();
    renderSearchResults(type, places);
  } catch (error) {
    console.error(error);
    showInlineMessage(resultsBox, "장소 검색에 실패했습니다. 잠시 후 다시 시도해 주세요.");
  }
}

function renderSearchResults(type, places) {
  const resultsBox = type === "start" ? els.startResults : els.endResults;
  resultsBox.innerHTML = "";

  if (!places.length) {
    showInlineMessage(resultsBox, "검색 결과가 없습니다. 지도를 눌러 직접 지정할 수 있습니다.");
    return;
  }

  places.forEach((place) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "result-item";
    button.innerHTML = `<strong>${escapeHtml(place.name || place.display_name)}</strong><span>${escapeHtml(
      place.display_name
    )}</span>`;
    button.addEventListener("click", () => {
      const point = {
        lat: Number(place.lat),
        lng: Number(place.lon),
      };
      setPoint(type, point, place.display_name);
      map.setView([point.lat, point.lng], Math.max(map.getZoom(), 14));
    });
    resultsBox.appendChild(button);
  });
}

function clearSearchResults(type) {
  const resultsBox = type === "start" ? els.startResults : els.endResults;
  resultsBox.innerHTML = "";
}

function showInlineMessage(container, message) {
  container.innerHTML = "";
  const item = document.createElement("div");
  item.className = "result-item";
  item.innerHTML = `<span>${escapeHtml(message)}</span>`;
  container.appendChild(item);
}

function useCurrentLocation() {
  if (!navigator.geolocation) {
    setStatus("위치 사용 불가");
    els.mapHint.textContent = "이 브라우저는 위치 기능을 지원하지 않습니다.";
    return;
  }

  setStatus("위치 확인 중");
  navigator.geolocation.getCurrentPosition(
    (position) => {
      const point = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
      };
      setPoint("start", point, "내 위치");
      map.setView([point.lat, point.lng], 15);
      setStatus(state.end ? "경로 준비 완료" : "도착지 선택 필요");
    },
    () => {
      setStatus("위치 권한 필요");
      els.mapHint.textContent = "브라우저 위치 권한을 허용하거나 출발지를 검색해 주세요.";
    },
    {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 30000,
    }
  );
}

async function buildRoute() {
  if (!state.start || !state.end) {
    setStatus("지점 선택 필요");
    els.mapHint.textContent = "출발지와 도착지를 모두 지정한 뒤 경로를 찾을 수 있습니다.";
    return;
  }

  setStatus("경로 계산 중");
  els.routeButton.disabled = true;
  els.directionsList.innerHTML = '<li class="empty-state">자전거 경로를 계산하고 있습니다.</li>';

  const coords = `${state.start.lng},${state.start.lat};${state.end.lng},${state.end.lat}`;
  const url = `${ROUTE_ENDPOINT}/${coords}?overview=full&geometries=geojson&steps=true&alternatives=false`;

  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error(`경로 서비스 응답 오류: ${response.status}`);
    }

    const data = await response.json();

    if (!data.routes || !data.routes.length) {
      throw new Error("경로를 찾지 못했습니다.");
    }

    state.routeData = data.routes[0];
    drawRoute(state.routeData);
    renderSummary(state.routeData);
    renderDirections(state.routeData);
    setStatus("완료");
    els.downloadGpxButton.disabled = false;
    els.copySummaryButton.disabled = false;

    if (els.cycleLayerToggle.checked) {
      await loadCycleLayerForRoute();
    }
  } catch (error) {
    console.error(error);
    setStatus("계산 실패");
    els.mapHint.textContent =
      "자전거 경로를 찾지 못했습니다. 지점을 조금 옮기거나 더 가까운 구간으로 나눠 시도해 보세요.";
    els.directionsList.innerHTML = '<li class="empty-state">경로 계산에 실패했습니다.</li>';
  } finally {
    els.routeButton.disabled = false;
  }
}

function drawRoute(route) {
  if (state.routeLayer) {
    map.removeLayer(state.routeLayer);
  }

  const latLngs = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
  state.routeLayer = L.polyline(latLngs, {
    pane: "routePane",
    color: "#0f8b8d",
    weight: 7,
    opacity: 0.92,
    lineJoin: "round",
  }).addTo(map);

  state.routeBounds = state.routeLayer.getBounds();
  map.fitBounds(state.routeBounds.pad(0.18));
}

function renderSummary(route) {
  els.distanceValue.textContent = formatDistance(route.distance);
  els.durationValue.textContent = formatDuration(route.duration);
}

function renderDirections(route) {
  const steps = route.legs.flatMap((leg) => leg.steps || []);
  els.stepCount.textContent = `${steps.length}개 구간`;
  els.directionsList.innerHTML = "";

  if (!steps.length) {
    els.directionsList.innerHTML = '<li class="empty-state">상세 안내가 제공되지 않는 경로입니다.</li>';
    return;
  }

  steps.forEach((step) => {
    const item = document.createElement("li");
    item.textContent = `${instructionFor(step)} · ${formatDistance(step.distance)}`;
    els.directionsList.appendChild(item);
  });
}

function instructionFor(step) {
  const maneuver = step.maneuver || {};
  const roadName = step.name ? `${step.name} 방면` : "다음 길";
  const modifier = modifierText(maneuver.modifier);

  if (maneuver.type === "depart") {
    return `${roadName}으로 출발`;
  }
  if (maneuver.type === "arrive") {
    return "목적지에 도착";
  }
  if (maneuver.type === "roundabout" || maneuver.type === "rotary") {
    return `${roadName}으로 회전교차로 진입`;
  }
  if (maneuver.type === "new name") {
    return `${roadName} 계속 진행`;
  }
  if (maneuver.type === "merge") {
    return `${roadName}으로 합류`;
  }
  if (maneuver.type === "fork") {
    return `${roadName}에서 ${modifier || "갈림길"} 방향`;
  }
  if (maneuver.type === "turn") {
    return `${modifier || "방향 전환"} 후 ${roadName}`;
  }

  return `${roadName} 계속 진행`;
}

function modifierText(modifier) {
  const dictionary = {
    left: "좌회전",
    right: "우회전",
    straight: "직진",
    "slight left": "왼쪽 완만히",
    "slight right": "오른쪽 완만히",
    "sharp left": "급좌회전",
    "sharp right": "급우회전",
    uturn: "유턴",
  };
  return dictionary[modifier] || "";
}

async function loadCycleLayerForRoute() {
  if (!state.routeBounds || !els.cycleLayerToggle.checked) {
    return;
  }

  const bounds = state.routeBounds.pad(0.08);
  const bbox = [
    bounds.getSouth().toFixed(5),
    bounds.getWest().toFixed(5),
    bounds.getNorth().toFixed(5),
    bounds.getEast().toFixed(5),
  ].join(",");

  if (state.cycleLayerLoadedFor === bbox && state.cycleLayer) {
    return;
  }

  setStatus("자전거길 확인 중");

  const query = `
    [out:json][timeout:14];
    (
      way["highway"="cycleway"](${bbox});
      way["cycleway"](${bbox});
      way["cycleway:left"](${bbox});
      way["cycleway:right"](${bbox});
      way["cycleway:both"](${bbox});
      relation["route"="bicycle"](${bbox});
    );
    out geom 3500;
  `;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        },
        body: new URLSearchParams({ data: query }),
      });

      if (!response.ok) {
        throw new Error(`Overpass 응답 오류: ${response.status}`);
      }

      const data = await response.json();
      drawCycleWays(data.elements || [], bbox);
      setStatus("완료");
      return;
    } catch (error) {
      console.warn(error);
    }
  }

  setStatus("자전거길 표시 실패");
}

function drawCycleWays(elements, bbox) {
  if (state.cycleLayer) {
    map.removeLayer(state.cycleLayer);
  }

  const lines = [];
  elements.forEach((element) => {
    if (element.type === "way" && Array.isArray(element.geometry)) {
      lines.push(element.geometry.map((point) => [point.lat, point.lon]));
    }
    if (element.type === "relation" && Array.isArray(element.members)) {
      element.members.forEach((member) => {
        if (Array.isArray(member.geometry)) {
          lines.push(member.geometry.map((point) => [point.lat, point.lon]));
        }
      });
    }
  });

  state.cycleLayer = L.layerGroup(
    lines.map((line) =>
      L.polyline(line, {
        pane: "cyclePane",
        color: "#26a269",
        weight: 3,
        opacity: 0.62,
      })
    )
  ).addTo(map);

  state.cycleLayerLoadedFor = bbox;
}

function toggleCycleLayer() {
  if (els.cycleLayerToggle.checked) {
    if (state.cycleLayer) {
      state.cycleLayer.addTo(map);
    } else {
      loadCycleLayerForRoute();
    }
  } else if (state.cycleLayer) {
    map.removeLayer(state.cycleLayer);
  }
}

function fitToRouteOrMarkers() {
  if (state.routeBounds) {
    map.fitBounds(state.routeBounds.pad(0.18));
    return;
  }

  const points = [state.start, state.end].filter(Boolean);
  if (!points.length) {
    map.setView(SEOUL, 12);
    return;
  }

  if (points.length === 1) {
    map.setView([points[0].lat, points[0].lng], 14);
    return;
  }

  const bounds = L.latLngBounds(points.map((point) => [point.lat, point.lng]));
  map.fitBounds(bounds.pad(0.22));
}

function clearRoute() {
  if (state.routeLayer) {
    map.removeLayer(state.routeLayer);
  }
  if (state.cycleLayer) {
    map.removeLayer(state.cycleLayer);
  }

  state.routeLayer = null;
  state.routeData = null;
  state.routeBounds = null;
  state.cycleLayer = null;
  state.cycleLayerLoadedFor = "";

  els.distanceValue.textContent = "-";
  els.durationValue.textContent = "-";
  els.stepCount.textContent = "0개 구간";
  els.directionsList.innerHTML = '<li class="empty-state">경로를 만들면 주요 회전 안내가 여기에 표시됩니다.</li>';
  els.downloadGpxButton.disabled = true;
  els.copySummaryButton.disabled = true;
  setStatus(state.start && state.end ? "경로 준비 완료" : "대기");
}

function updateRouteStatus() {
  if (state.start && state.end) {
    setStatus("경로 준비 완료");
  } else if (state.start) {
    setStatus("도착지 선택 필요");
  } else if (state.end) {
    setStatus("출발지 선택 필요");
  } else {
    setStatus("대기");
  }
}

function setStatus(text) {
  els.statusValue.textContent = text;
}

function formatDistance(meters) {
  if (!Number.isFinite(meters)) {
    return "-";
  }
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) {
    return "-";
  }

  const minutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;

  if (!hours) {
    return `${mins}분`;
  }
  if (!mins) {
    return `${hours}시간`;
  }
  return `${hours}시간 ${mins}분`;
}

function downloadGpx() {
  if (!state.routeData) {
    return;
  }

  const gpx = routeToGpx(state.routeData);
  const blob = new Blob([gpx], { type: "application/gpx+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "bicycle-trip-route.gpx";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function routeToGpx(route) {
  const trackPoints = route.geometry.coordinates
    .map(([lng, lat]) => `      <trkpt lat="${lat}" lon="${lng}"></trkpt>`)
    .join("\n");
  const startedAt = new Date().toISOString();

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Bicycle Trip Map" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>Bicycle Trip Route</name>
    <time>${startedAt}</time>
  </metadata>
  <trk>
    <name>${escapeXml(state.start?.label || "Start")} to ${escapeXml(state.end?.label || "End")}</name>
    <trkseg>
${trackPoints}
    </trkseg>
  </trk>
</gpx>
`;
}

async function copySummary() {
  if (!state.routeData) {
    return;
  }

  const text = [
    "Bicycle Trip Map 경로 요약",
    `출발: ${state.start.label}`,
    `도착: ${state.end.label}`,
    `거리: ${formatDistance(state.routeData.distance)}`,
    `예상 시간: ${formatDuration(state.routeData.duration)}`,
  ].join("\n");

  try {
    await navigator.clipboard.writeText(text);
    setStatus("요약 복사됨");
  } catch (error) {
    console.warn(error);
    setStatus("복사 실패");
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}
