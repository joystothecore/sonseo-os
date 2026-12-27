// The list of memories: categories, search, and candidates to review.
import { lineIcon } from "./pixel-ui.js";
import {
  $, apiFetch, escapeHtml, MEMORY_CATEGORIES_META, MEMORY_CATEGORY_LABEL_MAP, MEMORY_CATEGORY_MAP, readOr,
  showToast, state
} from "./app-base.js";
import { openMemoryEditModal, revokeMemoryItem } from "./app-memory-edit.js";
import { syncWithBackend } from "./app.js";

function buildCategorySelectOptionsHtml(selectedCategory) {
  const cur = MEMORY_CATEGORY_LABEL_MAP[selectedCategory] ? selectedCategory : "profile_preference";
  return MEMORY_CATEGORIES_META.map(
    (cat) => `<option value="${escapeHtml(cat.id)}"${cat.id === cur ? " selected" : ""}>${escapeHtml(cat.label)}</option>`
  ).join("");
}

export async function loadMemoryList() {
  if (!state.liveConnected) {
    renderMemoryTab();
    if ($("memoryCategoryModal")?.open) renderMemoryCategoryModal();
    return;
  }
  const params = new URLSearchParams();
  params.set("limit", "300");
  const res = await readOr(`/api/memory/list?${params.toString()}`);
  if (res.ok && !res.data?.degraded) {
    state.memories = Array.isArray(res.data.items) ? res.data.items : [];
    state.memoryCategoryCounts = res.data.categories || {};
    state.memoryTotalCount = Number(res.data.total_count ?? state.memories.length);
    state.memorySearched = true;
    renderMemoryTab();
    if ($("memoryCategoryModal")?.open) renderMemoryCategoryModal();
  } else {
    showToast("기억을 불러오지 못했어요. 잠시 뒤 다시 열어 주세요");
    return false;
  }
}

function createMemoryCardElement(m) {
  const card = document.createElement("div");
  card.className = "card";
  const catLabel = MEMORY_CATEGORY_LABEL_MAP[m.category] || m.category || "기타";
  card.innerHTML = `
    <div class="mem-card-top">
      <div class="micro-label">${escapeHtml(catLabel)}${m.stale ? " · 재확인 필요" : ""}</div>
      <div class="mem-card-actions">
        <button class="btn outline sm" data-mem-act="edit" type="button">수정</button>
        <button class="btn outline sm" data-mem-act="revoke" type="button">철회</button>
      </div>
    </div>
    <strong>${escapeHtml(m.value)}</strong>
  `;
  card.querySelector('[data-mem-act="edit"]').addEventListener("click", () => openMemoryEditModal(m));
  card.querySelector('[data-mem-act="revoke"]').addEventListener("click", () => revokeMemoryItem(m));
  return card;
}

function openMemoryCategoryModal(categoryId) {
  state.activeMemoryModal = { mode: "category", categoryId };
  state.memoryModalFilter = "";
  if ($("memoryCatModalFilter")) $("memoryCatModalFilter").value = "";
  renderMemoryCategoryModal();
  const dlg = $("memoryCategoryModal");
  if (dlg && !dlg.open) dlg.showModal();
}

function openMemorySearchModal(query) {
  state.activeMemoryModal = { mode: "search", query: String(query || "").trim() };
  state.memoryModalFilter = "";
  if ($("memoryCatModalFilter")) $("memoryCatModalFilter").value = "";
  renderMemoryCategoryModal();
  const dlg = $("memoryCategoryModal");
  if (dlg && !dlg.open) dlg.showModal();
}

export function renderMemoryCategoryModal() {
  const modalCtx = state.activeMemoryModal;
  const listEl = $("memoryCatModalList");
  if (!modalCtx || !listEl) return;

  const knownSet = new Set(MEMORY_CATEGORIES_META.map((c) => c.id));
  const inlineFilter = String(state.memoryModalFilter || "").trim().toLowerCase();

  let baseItems = [];
  if (modalCtx.mode === "category") {
    if (modalCtx.categoryId === "other") {
      $("memoryCatModalIcon").innerHTML = lineIcon("other");
      $("memoryCategoryModalTitle").textContent = "기타 기억";
      $("memoryCatModalSub").textContent = "분류되지 않은 확정 기억";
      baseItems = state.memories.filter((m) => !knownSet.has(m.category));
    } else {
      const meta = MEMORY_CATEGORY_MAP[modalCtx.categoryId] || { label: modalCtx.categoryId, desc: "" };
      $("memoryCatModalIcon").innerHTML = lineIcon(modalCtx.categoryId);
      $("memoryCategoryModalTitle").textContent = meta.label;
      $("memoryCatModalSub").textContent = meta.desc || "확정된 기억을 직접 열람하고 수정·철회할 수 있습니다.";
      baseItems = state.memories.filter((m) => m.category === modalCtx.categoryId);
    }
  } else {
    const q = modalCtx.query || "";
    $("memoryCatModalIcon").innerHTML = lineIcon("search");
    $("memoryCategoryModalTitle").textContent = q ? `"${q}" 검색 결과` : "전체 확정 기억";
    $("memoryCatModalSub").textContent = q ? "모든 카테고리에서 일치하는 확정 기억" : "카테고리별로 정리된 전체 확정 기억";
    const qLower = q.toLowerCase();
    baseItems = qLower
      ? state.memories.filter((m) => `${m.category || ""} ${m.key || ""} ${m.value || ""}`.toLowerCase().includes(qLower))
      : [...state.memories];
  }

  const filtered = inlineFilter
    ? baseItems.filter((m) => `${m.category || ""} ${m.key || ""} ${m.value || ""}`.toLowerCase().includes(inlineFilter))
    : baseItems;

  if ($("memoryCatModalCount")) {
    $("memoryCatModalCount").textContent = `${filtered.length}건`;
  }

  listEl.innerHTML = "";
  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="item-row">${inlineFilter ? `"${escapeHtml(state.memoryModalFilter)}"와 일치하는 기억이 없습니다.` : "이 카테고리에 확정된 기억이 아직 없습니다. 승인 대기 후보에서 승인해 보세요."}</div>`;
    return;
  }

  if (modalCtx.mode === "search") {
    for (const cat of MEMORY_CATEGORIES_META) {
      const groupItems = filtered.filter((m) => m.category === cat.id);
      if (groupItems.length === 0) continue;
      const head = document.createElement("div");
      head.className = "mem-group-head";
      head.innerHTML = `<span>${escapeHtml(cat.label)}</span><span>${groupItems.length}건</span>`;
      listEl.appendChild(head);
      for (const m of groupItems) {
        listEl.appendChild(createMemoryCardElement(m));
      }
    }
    const otherItems = filtered.filter((m) => !knownSet.has(m.category));
    if (otherItems.length > 0) {
      const head = document.createElement("div");
      head.className = "mem-group-head";
      head.innerHTML = `<span>기타</span><span>${otherItems.length}건</span>`;
      listEl.appendChild(head);
      for (const m of otherItems) {
        listEl.appendChild(createMemoryCardElement(m));
      }
    }
  } else {
    for (const m of filtered) {
      listEl.appendChild(createMemoryCardElement(m));
    }
  }
}

export function renderMemoryTab() {
  const read = !state.liveConnected || state.memorySearched;
  const amount = (n) => (read ? `${n}건` : "…");
  if ($("memoryTotalCount")) {
    $("memoryTotalCount").textContent = amount(state.memoryTotalCount || state.memories.length);
  }

  const gridBox = $("memoryCategoryGrid");
  if (gridBox) {
    gridBox.innerHTML = "";
    const knownSet = new Set(MEMORY_CATEGORIES_META.map((c) => c.id));
    const tiles = [...MEMORY_CATEGORIES_META];
    const otherItems = state.memories.filter((m) => !knownSet.has(m.category));
    if (otherItems.length > 0) {
      tiles.push({ id: "other", label: "기타" });
    }

    for (const cat of tiles) {
      const catItems =
        cat.id === "other" ? otherItems : state.memories.filter((m) => m.category === cat.id);
      const cnt = cat.id === "other" ? otherItems.length : Math.max(Number(state.memoryCategoryCounts?.[cat.id] || 0), catItems.length);

      const tile = document.createElement("button");
      tile.type = "button";
      tile.className = "row";
      tile.innerHTML = `${lineIcon(cat.id)}<span>${escapeHtml(cat.label)}</span><small>${escapeHtml(amount(cnt))}</small>`;
      tile.addEventListener("click", () => openMemoryCategoryModal(cat.id));
      gridBox.appendChild(tile);
    }
  }

  $("candidateCount").textContent = amount(state.candidates.length);
  const candBox = $("candidateList");
  candBox.innerHTML = "";
  if (state.candidates.length === 0) {
    candBox.innerHTML = `<div class="item-row">검토를 기다리는 기억 후보가 없어요.</div>`;
  } else {
    const visible = state.candidates.slice(0, state.candidateVisibleLimit);
    for (const c of visible) {
      const origCategory = MEMORY_CATEGORY_LABEL_MAP[c.category] ? c.category : "profile_preference";
      const origValue = String(c.value ?? "");
      const card = document.createElement("div");
      card.className = "candidate-card";
      card.innerHTML = `
        <div class="mem-card-top">
          <div class="micro-label accent-rose-text">승인 대기 후보</div>
          <span class="cand-edited-badge hidden">수정됨</span>
        </div>
        <div class="cand-edit-row">
          <select class="cand-cat-select" aria-label="후보 카테고리">${buildCategorySelectOptionsHtml(origCategory)}</select>
          <textarea class="cand-edit-input" rows="2" maxlength="1000" aria-label="후보 내용 수정"></textarea>
        </div>
        <div class="btn-row">
          <button class="btn primary" data-dec="approve" type="button">승인 확정</button>
          <button class="btn outline" data-dec="reject" type="button">거절</button>
        </div>
      `;
      const catSel = card.querySelector(".cand-cat-select");
      const valInput = card.querySelector(".cand-edit-input");
      const editedBadge = card.querySelector(".cand-edited-badge");
      const approveBtn = card.querySelector('[data-dec="approve"]');
      valInput.value = origValue;

      const syncEditedState = () => {
        const isEdited = valInput.value.trim() !== origValue.trim() || catSel.value !== origCategory;
        editedBadge.classList.toggle("hidden", !isEdited);
        approveBtn.textContent = isEdited ? "수정 반영 승인" : "승인 확정";
      };
      catSel.addEventListener("change", syncEditedState);
      valInput.addEventListener("input", syncEditedState);

      approveBtn.addEventListener("click", () => {
        const nextVal = valInput.value.trim();
        if (!nextVal) {
          showToast("기억 내용을 비워둘 수 없습니다.");
          return;
        }
        const nextCat = catSel.value;
        reviewCandidate(c.candidate_id, "approve", {
          editedValue: nextVal !== origValue.trim() ? nextVal : null,
          editedCategory: nextCat !== origCategory ? nextCat : null
        });
      });
      card.querySelector('[data-dec="reject"]').addEventListener("click", () => reviewCandidate(c.candidate_id, "reject"));
      candBox.appendChild(card);
    }

    if (state.candidates.length > state.candidateVisibleLimit) {
      const remain = state.candidates.length - state.candidateVisibleLimit;
      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "btn outline";
      moreBtn.textContent = `대기 후보 더 보기 (+${Math.min(20, remain)}건 / 남은 ${remain}건)`;
      moreBtn.addEventListener("click", () => {
        state.candidateVisibleLimit += 20;
        renderMemoryTab();
      });
      candBox.appendChild(moreBtn);
    }
  }
}

async function reviewCandidate(candidateId, decision, { editedValue = null, editedCategory = null } = {}) {
  if (!state.liveConnected) {
    const target = state.candidates.find((c) => c.candidate_id === candidateId);
    state.candidates = state.candidates.filter((c) => c.candidate_id !== candidateId);
    if (decision === "approve" && target) {
      state.memories.unshift({
        memory_id: `mem_demo_${Date.now()}`,
        category: editedCategory || target.category || "profile_preference",
        key: target.key || "",
        value: editedValue || target.value,
        version: 1
      });
    }
    renderMemoryTab();
    showToast(decision === "approve" ? "합성 데모: 기억 승인 완료" : "합성 데모: 후보 거절 완료");
    return;
  }
  const payload = { decision };
  if (decision === "approve") {
    if (editedValue !== null) payload.edited_value = editedValue;
    if (editedCategory !== null) payload.edited_category = editedCategory;
  }
  const res = await apiFetch(`/api/memory/candidates/${encodeURIComponent(candidateId)}/review`, {
    method: "POST",
    body: JSON.stringify(payload)
  });
  if (res.ok) {
    const edited = Boolean(editedValue || editedCategory);
    showToast(
      decision === "approve"
        ? edited
          ? "수정한 내용으로 기억에 승인 반영되었습니다."
          : "기억으로 승인 반영되었습니다."
        : "후보가 거절되었습니다."
    );
    await syncWithBackend();
  } else if (
    res.data?.code === "SECRET_CONTENT_BLOCKED" ||
    res.data?.code === "PROHIBITED_SECRET_CONTENT" ||
    res.data?.code === "CREDENTIALS_HARD_BLOCKED" ||
    res.data?.code === "PROHIBITED_CATEGORY"
  ) {
    showToast("비밀번호·계좌번호·카드번호·API키 등 보안정보는 저장할 수 없습니다.");
  } else {
    showToast(`검토 실패: ${res.data?.code || res.status}`);
  }
}
export async function readMemories() {
  const [cands, listed] = await Promise.all([readOr("/api/memory/candidates"), loadMemoryList()]);
  if (cands.ok) state.candidates = cands.data.candidates || [];
  renderMemoryTab();
  if (listed === false) throw new Error("memory_list");
}

export function wireMemory() {
  $("memorySearchForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = $("memorySearchInput").value.trim();
    state.memorySearchQuery = q;
    if (!state.liveConnected) {
      if (state.memories.length === 0) {
        state.memories = [
          {
            memory_id: "mem_demo_1",
            category: "project_dev",
            value: `[합성 데모] "${q || "전체"}" 승인 기억 예시`,
            version: 1
          }
        ];
      }
      renderMemoryTab();
      openMemorySearchModal(q);
      return;
    }
    if (state.memories.length === 0) {
      await loadMemoryList();
    }
    openMemorySearchModal(q);
  });

  $("memoryCatModalFilter")?.addEventListener("input", (e) => {
    state.memoryModalFilter = e.target.value || "";
    renderMemoryCategoryModal();
  });
}
