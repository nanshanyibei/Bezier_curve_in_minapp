/** 最小 wx 全局桩：内存 storage + USER_DATA_PATH */
const path = require('path');

function createWxStub(initial) {
  const store = Object.assign({}, initial || {});
  return {
    _store: store,
    env: { USER_DATA_PATH: path.join(process.cwd(), '.tmp-user-data') },
    getStorageSync(k) {
      return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : '';
    },
    setStorageSync(k, v) { store[k] = v; },
    removeStorageSync(k) { delete store[k]; }
  };
}

/** 把假 cb 塞进 require 缓存，让依赖 './cb' 的模块拿到桩 */
function installCb(cb) {
  const p = require.resolve('../../utils/cb');
  require.cache[p] = { id: p, filename: p, loaded: true, exports: cb };
}

function freshRequire(relFromRoot) {
  const p = require.resolve(path.resolve(__dirname, '..', '..', relFromRoot));
  delete require.cache[p];
  return require(p);
}

module.exports = { createWxStub, installCb, freshRequire };
