function hasSupabaseConfig() {
  const config = window.EXPENSE_LEDGER_SUPABASE || {};
  try {
    const url = new URL(String(config.url || "").trim());
    return url.protocol === "https:" &&
      url.hostname.endsWith(".supabase.co") &&
      (url.pathname === "/" || url.pathname === "") &&
      !url.search && !url.hash &&
      /^sb_publishable_/.test(String(config.publishableKey || "").trim());
  } catch (_) {
    return false;
  }
}

function createExpenseLedgerSupabaseClient() {
  if (!hasSupabaseConfig() || !window.supabase?.createClient) return null;
  const config = window.EXPENSE_LEDGER_SUPABASE;
  return window.supabase.createClient(
    String(config.url).trim().replace(/\/$/, ""),
    String(config.publishableKey).trim(),
    {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    },
  );
}

const expenseLedgerSupabase = createExpenseLedgerSupabaseClient();

class SupabaseStorageAdapter {
  constructor(client) {
    this.client = client;
    this.monthBases = new Map();
  }

  async authenticatedUser() {
    if (!this.client) throw new Error("Supabase 尚未設定");
    const { data, error } = await this.client.auth.getUser();
    if (error || !data.user) throw new Error("請先登入 Supabase");
    return data.user;
  }

  async get(key) {
    const user = await this.authenticatedUser();
    const { data, error } = await this.client.from("ledger_storage")
      .select("value").eq("user_id", user.id).eq("storage_key", key)
      .maybeSingle();
    if (error) throw error;
    if (this.isMonth(key)) {
      this.monthBases.set(user.id + key, data?.value ?? "[]");
    }
    return data ? { value: data.value } : null;
  }

  async getMonths(keys) {
    const user = await this.authenticatedUser();
    const rows = new Map();
    for (let i = 0; i < keys.length; i += 24) {
      const { data, error } = await this.client.from("ledger_storage")
        .select("storage_key,value").eq("user_id", user.id)
        .in("storage_key", keys.slice(i, i + 24));
      if (error) throw error;
      for (const row of data) {
        rows.set(row.storage_key, row);
        this.monthBases.set(user.id + row.storage_key, row.value);
      }
    }
    return rows;
  }

  isMonth(key) {
    return /^expense-entries-\d{4}-\d{2}$/.test(key);
  }

  async writeMonth(userId, key, desired, remove = false) {
    const base = this.monthBases.get(userId + key) ?? "[]";
    const index = (value) => {
      const items = JSON.parse(value);
      const rows = new Map(items.map((item) => [item.id, item]));
      if (rows.size !== items.length || items.some((item) => !item.id)) {
        throw new Error("月份資料有重複或缺少 ID，已停止寫入");
      }
      return rows;
    };
    const before = index(base), after = index(desired);
    const changed = [...new Set([...before.keys(), ...after.keys()])].filter(
      (id) => JSON.stringify(before.get(id)) !== JSON.stringify(after.get(id)),
    );
    if (!changed.length && !remove) return { ok: true };
    const table = () => this.client.from("ledger_storage");
    const own = (query) => query.eq("user_id", userId).eq("storage_key", key);
    for (let attempt = 0; attempt < 4; attempt++) {
      const { data, error } = await own(table().select("value,updated_at"))
        .maybeSingle();
      if (error) throw error;
      const remote = index(data?.value ?? "[]");
      for (const id of changed) {
        const current = JSON.stringify(remote.get(id));
        if (
          current !== JSON.stringify(before.get(id)) &&
          current !== JSON.stringify(after.get(id))
        ) {
          throw new Error("同一筆交易已在其他裝置變更，請重新載入");
        }
        if (after.has(id)) remote.set(id, after.get(id));
        else remote.delete(id);
      }
      const value = JSON.stringify([...remote.values()]);
      if (value !== (data?.value ?? "[]") || (remove && data && !remote.size)) {
        const updated_at = new Date(
          Math.max(
            Date.now(),
            Date.parse(data?.updated_at || "1970-01-01") + 1,
          ),
        ).toISOString();
        const result = data
          ? await own(
            remove && !remote.size
              ? table().delete()
              : table().update({ value, updated_at }),
          )
            .eq("updated_at", data.updated_at).select("storage_key")
          : await table().insert({
            user_id: userId,
            storage_key: key,
            value,
            updated_at,
          }).select("storage_key");
        if (!data && result.error?.code === "23505") continue;
        if (result.error) throw result.error;
        if (!result.data.length) continue;
      }
      // Keep the base aligned with this client's in-memory view.
      this.monthBases.set(userId + key, desired);
      return { ok: true };
    }
    throw new Error("月份正在其他裝置更新，請重新載入");
  }

  async set(key, value) {
    const user = await this.authenticatedUser();
    if (this.isMonth(key)) return this.writeMonth(user.id, key, value);
    const { error } = await this.client.from("ledger_storage").upsert({
      user_id: user.id,
      storage_key: key,
      value,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id,storage_key" });
    if (error) throw error;
    return { ok: true };
  }

  async delete(key) {
    const user = await this.authenticatedUser();
    if (this.isMonth(key)) return this.writeMonth(user.id, key, "[]", true);
    const { error } = await this.client.from("ledger_storage").delete()
      .eq("user_id", user.id).eq("storage_key", key);
    if (error) throw error;
    return { ok: true };
  }

  async list(prefix) {
    const user = await this.authenticatedUser();
    const { data, error } = await this.client.from("ledger_storage")
      .select("storage_key").eq("user_id", user.id)
      .like("storage_key", `${prefix}%`).order("storage_key");
    if (error) throw error;
    return { keys: data.map((row) => row.storage_key) };
  }
}

async function initializeCloudPanel() {
  const panel = document.getElementById("cloudPanel");
  if (!panel) return;
  if (storageMode === "file") {
    panel.hidden = true;
    document.body.classList.remove("auth-checking");
    document.body.classList.remove("auth-locked");
    return;
  }
  panel.open = true;
  const status = document.getElementById("cloudStatus");
  const form = document.getElementById("cloudAuthForm");
  const email = document.getElementById("cloudEmail");
  const password = document.getElementById("cloudPassword");
  const signOut = document.getElementById("cloudSignOutBtn");

  if (!hasSupabaseConfig()) {
    const config = window.EXPENSE_LEDGER_SUPABASE;
    if (!config) {
      status.textContent = "瀏覽器沒有載入 js/supabase-config.js";
    } else if (!String(config.url || "").trim()) {
      status.textContent = "Supabase Project URL 仍是空白";
    } else if (!String(config.publishableKey || "").trim()) {
      status.textContent = "Supabase publishable key 仍是空白";
    } else {
      status.textContent = "Supabase URL 或 publishable key 格式無法辨識";
    }
    form.hidden = true;
    document.body.classList.remove("auth-checking");
    return;
  }
  if (!window.supabase?.createClient) {
    status.textContent =
      "Supabase SDK 載入失敗，請檢查網路連線或瀏覽器內容阻擋設定";
    form.hidden = true;
    document.body.classList.remove("auth-checking");
    return;
  }
  if (!expenseLedgerSupabase) {
    status.textContent = "無法建立 Supabase 連線，請重新整理後再試";
    form.hidden = true;
    document.body.classList.remove("auth-checking");
    return;
  }

  const renderSession = async () => {
    const { data } = await expenseLedgerSupabase.auth.getUser();
    const user = data.user || null;
    status.textContent = user ? `已登入：${user.email}` : "尚未登入 Supabase";
    document.getElementById("cloudPanelLabel").textContent = user
      ? "雲端已同步"
      : "帳號登入";
    form.hidden = !!user;
    signOut.hidden = !user;
    panel.classList.toggle("session-active", !!user);
    document.body.classList.toggle("auth-locked", !user);
    panel.open = !user;
    document.body.classList.remove("auth-checking");
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    status.textContent = "登入中…";
    const { error } = await expenseLedgerSupabase.auth.signInWithPassword({
      email: email.value.trim(),
      password: password.value,
    });
    if (error) {
      status.textContent = `登入失敗：${error.message}`;
    } else {
      window.location.reload();
    }
  });
  signOut.addEventListener("click", async () => {
    await expenseLedgerSupabase.auth.signOut();
    window.location.reload();
  });
  await renderSession();
}
