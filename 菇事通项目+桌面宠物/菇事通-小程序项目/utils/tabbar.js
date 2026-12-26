/**
 * 自定义 tabBar 与页面的联动。
 *
 * 自定义 tabBar 组件自己的 attached / pageLifetimes.show 触发时，
 * getCurrentPages() 拿到的常常还是上一个页面（页面栈尚未切换完成），
 * 靠它反推高亮会索引漂移。可靠做法是：由页面 onShow 主动把 route 告诉 tabBar。
 */

var ROUTES = {
  index: '/pages/index/index',
  attendance: '/pages/attendance/index',
  piecework: '/pages/piecework/index',
  people: '/pages/people/index',
  mine: '/pages/mine/index'
};

/** 读取当前页面栈顶路由，统一成带前导斜杠的形式 */
function currentRoute() {
  var pages = getCurrentPages ? getCurrentPages() : [];
  if (!pages || !pages.length) return '';
  var route = pages[pages.length - 1].route || '';
  if (!route) return '';
  return route.charAt(0) === '/' ? route : '/' + route;
}

/**
 * 把当前页同步给 tabBar。
 * 首次进入 tab 页时 getTabBar() 可能还没挂载，因此带几次重试。
 */
function sync(page, key, retry) {
  var route = ROUTES[key];
  if (!route || !page || typeof page.getTabBar !== 'function') return false;

  var bar = null;
  try {
    bar = page.getTabBar();
  } catch (e) {
    bar = null;
  }

  if (bar && typeof bar.sync === 'function') {
    bar.sync(route);
    return true;
  }

  var left = typeof retry === 'number' ? retry : 8;
  if (left <= 0) return false;

  setTimeout(function () {
    sync(page, key, left - 1);
  }, 50);
  return false;
}

module.exports = {
  ROUTES: ROUTES,
  currentRoute: currentRoute,
  sync: sync
};
