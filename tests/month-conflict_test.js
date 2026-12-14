import assert from "node:assert/strict";

Deno.test("同月並行新增會合併，衝突的修改與刪除會停止", async () => {
  const source = await Deno.readTextFile(
    new URL("../js/cloud.js", import.meta.url),
  );
  const Adapter = new Function(
    "window",
    source + "\nreturn SupabaseStorageAdapter;",
  )({});
  let row = null;
  const client = {
    auth: { getUser: () => ({ data: { user: { id: "test" } } }) },
    from() {
      let operation, payload, version;
      return {
        eq(name, value) {
          if (name === "updated_at") version = value;
          return this;
        },
        maybeSingle: () => ({ data: row && { ...row } }),
        update(value) {
          operation = "update";
          payload = value;
          return this;
        },
        insert(value) {
          operation = "insert";
          payload = value;
          return this;
        },
        delete() {
          operation = "delete";
          return this;
        },
        select() {
          if (!operation) return this;
          if (operation === "insert" && row) {
            return { error: { code: "23505" } };
          }
          if (operation !== "insert" && row?.updated_at !== version) {
            return { data: [] };
          }
          row = operation === "delete" ? null : { ...row, ...payload };
          return { data: [{}] };
        },
      };
    },
  };
  const a = new Adapter(client),
    b = new Adapter(client),
    key = "expense-entries-2026-12";
  const first = { id: "a", amount: 1 }, second = { id: "b", amount: 2 };
  await Promise.all([
    a.set(key, JSON.stringify([first])),
    b.set(key, JSON.stringify([second])),
  ]);
  assert.equal(JSON.parse(row.value).length, 2);
  const snapshot = JSON.parse((await a.get(key)).value);
  await b.get(key);
  await a.set(
    key,
    JSON.stringify(snapshot.map((x) => x.id === "a" ? { ...x, amount: 3 } : x)),
  );
  await assert.rejects(
    b.set(
      key,
      JSON.stringify(
        snapshot.map((x) => x.id === "a" ? { ...x, amount: 4 } : x),
      ),
    ),
    /其他裝置/,
  );
  await assert.rejects(b.delete(key), /其他裝置/);
  await b.get(key);
  await b.delete(key);
  assert.equal(row, null);
});
