'use strict';
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
function fakeDb() {
  const db = {
    rows: [], calls: [], fail: false,
    auth: { admin: { getUserById: async id => ({ data: { user: [A, B].includes(id) ? { id } : null }, error: null }) } },
    from(table) {
      if (table !== 'config') throw new Error('Somente namespace config deve ser usado');
      const q = { operation: 'select', filters: [], payload: null, singleResult: false,
        select() { return this; }, eq(field, value) { this.filters.push([field, value, 'eq']); return this; },
        gt(field, value) { this.filters.push([field, value, 'gt']); return this; },
        limit() { return this; }, single() { this.singleResult = true; return this; }, maybeSingle() { this.singleResult = true; return this; },
        insert(row) { this.operation = 'insert'; this.payload = structuredClone(row); return this; },
        upsert(row, options) { this.operation = 'upsert'; this.payload = structuredClone(row); this.options = options; return this; },
        update(row) { this.operation = 'update'; this.payload = structuredClone(row); return this; },
        then(resolve, reject) {
          Promise.resolve().then(() => {
            db.calls.push({ operation: this.operation, filters: this.filters, payload: this.payload });
            if (db.fail) return { data: null, error: new Error('sensitive-db-detail') };
            const match = row => this.filters.every(([field, value, op]) => {
              const actual = field.includes('->>') ? row[field.split('->>')[0]]?.[field.split('->>')[1]] : row[field];
              return op === 'gt' ? actual > value : actual === value;
            });
            let found = db.rows.filter(match);
            if (this.operation === 'insert') {
              if (db.rows.some(row => row.id === this.payload.id && row.tenant_id === this.payload.tenant_id)) return { data: null, error: new Error('duplicate') };
              db.rows.push(this.payload); found = [this.payload];
            }
            if (this.operation === 'upsert') {
              const idx = db.rows.findIndex(row => row.id === this.payload.id && row.tenant_id === this.payload.tenant_id);
              if (idx < 0) db.rows.push(this.payload);
              else if (!this.options?.ignoreDuplicates) db.rows[idx] = this.payload;
              found = [idx < 0 ? this.payload : db.rows[idx]];
            }
            if (this.operation === 'update') { for (const row of found) Object.assign(row, this.payload); }
            return { data: structuredClone(this.singleResult ? found[0] || null : found), error: null };
          }).then(resolve, reject);
        },
      };
      return q;
    },
  };
  return db;
}
module.exports = { A, B, fakeDb };
