/*
 * icons.js —— ribbon 按钮图标（由 installer/make_icons.py 生成，请勿手工修改）
 * WPS 的 getImage 回调需要返回 base64 字符串。
 */
var ETBOX = (typeof ETBOX !== 'undefined' && ETBOX) ? ETBOX : {};

ETBOX.ICONS = {
  "console": 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAc0lEQVR42u3XwQ0AEAwFUPuY0cCm4MoBRctXbeLcl6aSX+fQy4eYdt6VplsYqeYkhHTzLuJU8yYCEsBVQ0BLKQmoEAYwwBOA2X+uD2A7MDNynYA/d6BErH5DUia4DqAkIq6xvxXJ1CZj3MME4jSDOE5PVgbLqKOACICLswAAAABJRU5ErkJggg==',
  "merge": 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAkklEQVR42tWXUQ7AIAhDvcXu70W33yWbWMRCbeIf2qdihNbUdfV+R0aJaQiGZQ5BsM1NiCzzIYQswEjR2JD538Ke2A/Eivl7YU/sOQDlV8BOQhgg5SmiEzyiAKAQtBNAIKhXMIOg54AFkZKE5a+gBGCHlgF2ivYbRiDMmoANAFVEabtn54FcZazbmEi0ZhLNaaYeorIiQoAv7zsAAAAASUVORK5CYII=',
  "salary": 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAZUlEQVR42mNgGOzgRbPVf0rwgFhKkWNoZTlRjqC15XgdQS/LcToCXQEtwOB1ALYgorUDUBwxKB1A14Q4GgWjaWA0CkYdMJoIRx0w4GlgtEU0KByA7ghaOmDwdkwGRddsUHRO6QkASbV8Z8JVKEkAAAAASUVORK5CYII=',
  "nav": 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAj0lEQVR42u2XQQrAIAwEfWWf0a/2SS3eSjFxg2YTShZ68eAM2oXYWvacx3WvfCHQJRkvOCThDVclWHBRIq1Az2gNCSygwb+bWQNJzODvzWgC4Sfg/Q/AApQmpBYIvYKqYdWwaviLGmoilBpqEtOZYNcJjCRoE5EkQZsJJTHaZAzDvSRMcA8JM3y3TE/q1/cDXPSRGrvkjNUAAAAASUVORK5CYII=',
  "blankrows": 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAb0lEQVR42mNgGOzAannuf0rwgFhKkWNoZTlRjqC15XgdQS/LcToCXQEtwOB1ALYgorUDUBwxKB1A14Q46gBCaYAW/FEHjCbCoZULRmZRPOoAureKBnWTjBb8wecAdEfQ0gGDt2MyKLpmg6JzSk8AAM98OQwpYaf+AAAAAElFTkSuQmCC',
  "about": 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAApklEQVR42u2XQRKAMAgD+1if4C98tI53aUNS2hxkxhNKVkEKrbnbcV63cm0RlWCqxCGIavEuxCrxEIIN9NpSAMTSAIrwyAdBZMV7KchAQAC9YKyPAkBSgj4LA4zeQvXDAMpvWA6AFvB0ALTaaQA0MJqmr3u8v8APkOl0ZX0g0wmZQpbOArQNywCRWARAnYYMhDoPeE1EFjPh9rHcYjGxWM0sltOV9gCbGLqTgbTEcQAAAABJRU5ErkJggg==',
};

/** ribbon getImage 回调：按控件 id 返回对应图标 */
ETBOX.getIconByControlId = function (controlId) {
  var map = {
    btnConsole: 'console',
    btnMergeSheets: 'merge',
    btnSalary: 'salary',
    btnNav: 'nav',
    btnBlankRows: 'blankrows',
    btnAbout: 'about'
  };
  var key = map[controlId];
  return key ? (ETBOX.ICONS[key] || '') : '';
};
