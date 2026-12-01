// utils/brand_match.js
// 「＋ 新增品牌」之后，在服务端返回的品牌列表里认出刚加的那一条。
// 服务端判断「列表里是否已经有」时去首尾空格、不分大小写，已经有就不重复添加，所以这里按同样口径比对。

function trimText(v) {
  return v == null ? '' : String(v).trim();
}

function findBrand(brandList, name) {
  const list = brandList || [];
  const key = trimText(name).toLowerCase();
  if (!key) return null;
  return list.find((b) => b.brand_name === name)
    || list.find((b) => trimText(b.brand_name).toLowerCase() === key)
    || null;
}

// 要写进订单 / 装备的品牌文字。列表里认不出时的兜底和服务端 displayedName 一致：中文名没填就不带斜杠。
function brandText(brandList, name, chineseName) {
  const found = findBrand(brandList, name);
  if (found) return found.displayedName;
  const english = trimText(name);
  const chinese = trimText(chineseName);
  return chinese ? english + '/' + chinese : english;
}

// 新增品牌之后要写进订单 / 装备的品牌文字：服务端给了实际用上的品牌就用它的，认不出（退回旧接口时）才按名字兜底
function addedText(result, name, chineseName) {
  if (result && result.used) return result.used.displayedName;
  return brandText(result && result.brands, name, chineseName);
}

// 输入的是某个品牌的旧名字：告诉店员实际用上的是哪个
function notifyAlias(result) {
  if (!result || !result.aliasName || !result.used) return;
  wx.showToast({ title: '「' + result.aliasName + '」现在用「' + result.used.displayedName + '」', icon: 'none' });
}

// 请求层拿得到原因时已经弹出来了，别用笼统的话盖掉它；拿不到才补一句
function notifyAddFailure(err) {
  if (typeof err === 'string' && err) return;
  wx.showToast({ title: '新增品牌失败', icon: 'none' });
}

module.exports = { trimText, findBrand, brandText, addedText, notifyAlias, notifyAddFailure };
