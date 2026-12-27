// Adding, changing and taking back a memory.
import { $, apiFetch, MEMORY_CATEGORY_LABEL_MAP, showToast, state } from "./app-base.js";
import { loadMemoryList, renderMemoryCategoryModal, renderMemoryTab } from "./app-memory.js";
import { syncWithBackend } from "./app.js";

function openMemoryAddModal(defaultCategory = "profile_preference") {
  const safeCat = MEMORY_CATEGORY_LABEL_MAP[defaultCategory] ? defaultCategory : "profile_preference";
  if ($("memoryAddCategory")) $("memoryAddCategory").value = safeCat;
  if ($("memoryAddValue")) $("memoryAddValue").value = "";
  if ($("memoryAddAutoApprove")) $("memoryAddAutoApprove").checked = true;
  $("memoryAddModal")?.showModal();
  $("memoryAddValue")?.focus();
}

export function openMemoryEditModal(mem) {
  state.editingMemory = mem;
  const catLabel = MEMORY_CATEGORY_LABEL_MAP[mem.category] || mem.category || "성향 · 취향";
  if ($("memoryEditMeta")) {
    $("memoryEditMeta").textContent = catLabel;
  }
  if ($("memoryEditCategory")) {
    $("memoryEditCategory").value = MEMORY_CATEGORY_LABEL_MAP[mem.category] ? mem.category : "profile_preference";
  }
  if ($("memoryEditValue")) {
    $("memoryEditValue").value = mem.value || "";
  }
  $("memoryEditModal")?.showModal();
}

export async function revokeMemoryItem(mem) {
  if (!window.confirm(`이 기억을 철회할까요?\n\n"${mem.value}"\n\n철회하면 AI와 검색에서 즉시 제외됩니다.`)) {
    return;
  }
  if (!state.liveConnected) {
    state.memories = state.memories.filter((item) => item.memory_id !== mem.memory_id);
    renderMemoryTab();
    if ($("memoryCategoryModal")?.open) renderMemoryCategoryModal();
    showToast("합성 데모: 기억 철회 완료");
    return;
  }
  const res = await apiFetch(`/api/memory/${encodeURIComponent(mem.memory_id)}/revoke`, {
    method: "POST",
    body: JSON.stringify({ approval_confirmed: true, reason: "owner_ui_revoke" })
  });
  if (res.ok) {
    showToast("기억이 철회되어 AI 참고 목록에서 즉시 제외되었습니다.");
    await loadMemoryList();
  } else {
    showToast(`기억 철회 실패 (${res.data?.code || res.status})`);
  }
}

export function wireMemoryEdit() {
  $("btnOpenMemoryAdd")?.addEventListener("click", () => {
    openMemoryAddModal("profile_preference");
  });

  $("btnCatModalAddMemory")?.addEventListener("click", () => {
    const activeCat =
      state.activeMemoryModal?.mode === "category" && MEMORY_CATEGORY_LABEL_MAP[state.activeMemoryModal.categoryId]
        ? state.activeMemoryModal.categoryId
        : "profile_preference";
    openMemoryAddModal(activeCat);
  });

  $("memoryAddForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const category = $("memoryAddCategory")?.value || "profile_preference";
    const value = $("memoryAddValue")?.value.trim() || "";
    const autoApprove = Boolean($("memoryAddAutoApprove")?.checked);
    if (!value) {
      showToast("기억 내용을 입력해 주세요.");
      return;
    }

    const submitBtn = $("btnSubmitMemoryAdd");
    if (submitBtn) submitBtn.disabled = true;

    try {
      if (!state.liveConnected) {
        if (autoApprove) {
          state.memories.unshift({
            memory_id: `mem_demo_${Date.now()}`,
            category,
            key: `self.manual_${Date.now().toString(36)}`,
            value,
            version: 1
          });
        } else {
          state.candidates.unshift({
            candidate_id: `cand_demo_${Date.now()}`,
            category,
            key: `self.manual_${Date.now().toString(36)}`,
            value,
            status: "pending"
          });
        }
        $("memoryAddModal")?.close();
        renderMemoryTab();
        if ($("memoryCategoryModal")?.open) renderMemoryCategoryModal();
        showToast(autoApprove ? "합성 데모: 기억이 바로 저장되었습니다." : "합성 데모: 승인 대기 후보로 등록되었습니다.");
        return;
      }

      const uniqueAttr = `manual_${Date.now().toString(36)}`;
      const createRes = await apiFetch("/api/memory/candidates", {
        method: "POST",
        body: JSON.stringify({
          category,
          subject: "self",
          attribute: uniqueAttr,
          value,
          source_label: "Owner Direct Web Entry"
        })
      });

      if (!createRes.ok) {
        const code = createRes.data?.code || createRes.status;
        if (
          code === "SECRET_CONTENT_BLOCKED" ||
          code === "PROHIBITED_SECRET_CONTENT" ||
          code === "CREDENTIALS_HARD_BLOCKED" ||
          code === "PROHIBITED_CATEGORY"
        ) {
          showToast("비밀번호·계좌번호·카드번호·API키 등 보안정보는 저장할 수 없습니다.");
        } else if (code === "FORMULA_INJECTION_BLOCKED") {
          showToast("수식 문자(=, +, -, @)로 시작하는 내용은 저장할 수 없습니다.");
        } else {
          showToast(`기억 등록 실패 (${code})`);
        }
        return;
      }

      const candId = createRes.data?.candidate?.candidate_id;
      if (autoApprove && candId) {
        const approveRes = await apiFetch(`/api/memory/candidates/${encodeURIComponent(candId)}/review`, {
          method: "POST",
          body: JSON.stringify({ decision: "approve", reason: "owner_direct_add" })
        });
        $("memoryAddModal")?.close();
        await syncWithBackend();
        if (approveRes.ok) {
          const catLabel = MEMORY_CATEGORY_LABEL_MAP[category] || category;
          showToast(`[${catLabel}] 카테고리에 기억이 저장되었습니다.`);
        } else if (approveRes.data?.code === "CONFLICT_RESOLUTION_REQUIRED") {
          showToast("비슷한 기존 기억과 충돌이 있어 승인 대기 후보에 저장되었습니다.");
        } else {
          showToast("후보로 등록되었으나 즉시 확정 중 오류가 발생했습니다. 아래 승인 대기 후보에서 확인해 주세요.");
        }
      } else {
        $("memoryAddModal")?.close();
        await syncWithBackend();
        showToast("승인 대기 후보로 등록되었습니다.");
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  $("memoryEditForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const mem = state.editingMemory;
    if (!mem) return;
    const newValue = $("memoryEditValue").value.trim();
    const newCategory = $("memoryEditCategory").value;
    if (!newValue) {
      showToast("기억 내용을 입력해 주세요.");
      return;
    }
    if (!state.liveConnected) {
      mem.value = newValue;
      mem.category = newCategory;
      mem.version = (Number(mem.version) || 1) + 1;
      $("memoryEditModal").close();
      renderMemoryTab();
      if ($("memoryCategoryModal")?.open) renderMemoryCategoryModal();
      showToast("합성 데모: 기억 수정 완료");
      return;
    }
    const editPayload = {
      new_value: newValue,
      expected_version: mem.version ?? null,
      reason: "owner_ui_edit",
      approval_confirmed: true
    };
    if (newCategory && newCategory !== mem.category) {
      editPayload.new_category = newCategory;
    }
    const res = await apiFetch(`/api/memory/${encodeURIComponent(mem.memory_id)}/correct`, {
      method: "POST",
      body: JSON.stringify(editPayload)
    });
    if (res.ok) {
      $("memoryEditModal").close();
      state.editingMemory = null;
      showToast("기억이 수정 저장되었습니다.");
      await loadMemoryList();
    } else if (
      res.data?.code === "SECRET_CONTENT_BLOCKED" ||
      res.data?.code === "PROHIBITED_SECRET_CONTENT" ||
      res.data?.code === "CREDENTIALS_HARD_BLOCKED" ||
      res.data?.code === "PROHIBITED_CATEGORY"
    ) {
      showToast("비밀번호·계좌번호·카드번호·API키 등 보안정보는 저장할 수 없습니다.");
    } else if (res.data?.code === "FORMULA_INJECTION_BLOCKED") {
      showToast("수식 문자(=, +, -, @)로 시작하는 내용은 저장할 수 없습니다.");
    } else if (res.data?.code === "VERSION_CONFLICT") {
      showToast("다른 곳에서 먼저 수정된 기억입니다. 새로고침 후 다시 저장해 주세요.");
      await loadMemoryList();
    } else {
      showToast(`기억 수정 실패 (${res.data?.code || res.status})`);
    }
  });
}
