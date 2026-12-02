// utils/brand_filter.js
// 选品牌弹层里「输入首字母筛选」的规则。纯函数，弹层组件和测试共用。
//   输入的是英文字母：只看英文名。名字开头、后面某个单词的开头、各单词首字母连起来（bc → Black Crows）都算，
//     名字开头的排在前面，同一档里保持服务端给的顺序；不认中间（ton 找不到 Burton）。
//     不看中文名：库里有一批品牌的中文名是历史遗留的 undefined / null 字样，看了会让一堆品牌冒出来。
//   输入的是汉字：看中文名里有没有这几个字。
// 空输入返回全部。每一项带着它在传入列表里的位置，点选时按这个位置取品牌。

const SPLIT = /[\s/\-_.,，、·()（）]+/;
const NON_ASCII = /[^\x00-\x7f]/;

function lower(v) {
  return v == null ? '' : String(v).toLowerCase().trim();
}

// 0：名字开头；1：后面某个单词的开头，或各单词首字母连起来；-1：不匹配
function englishRank(name, key) {
  const text = lower(name);
  if (!text) return -1;
  if (text.replace(/\s+/g, '').startsWith(key)) return 0;
  const words = text.split(SPLIT).filter(Boolean);
  if (words.slice(1).some((w) => w.startsWith(key))) return 1;
  if (words.map((w) => w[0]).join('').startsWith(key)) return 1;
  return -1;
}

function chineseRank(name, key) {
  const text = lower(name);
  if (!text || text.indexOf(key) < 0) return -1;
  return text.startsWith(key) ? 0 : 1;
}

function filterBrandOptions(brands, keyword) {
  const list = brands || [];
  const key = lower(keyword).replace(/\s+/g, '');
  const all = list.map((b, index) => ({ index, name: b.displayedName }));
  if (!key) return all;
  const rankOf = NON_ASCII.test(key)
    ? (b) => chineseRank(b.chinese_name, key)
    : (b) => englishRank(b.brand_name, key);
  return all
    .map((row) => ({ row, rank: rankOf(list[row.index]) }))
    .filter((x) => x.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.row.index - b.row.index)
    .map((x) => x.row);
}

// 交给选品牌弹层的品牌：只留筛选和显示要用的三个字段，免得整张品牌表（编号、隐藏标记等）都塞进 setData
function pickerBrands(list) {
  return (list || []).map((b) => ({
    displayedName: b.displayedName, brand_name: b.brand_name, chinese_name: b.chinese_name,
  }));
}

module.exports = { filterBrandOptions, pickerBrands };
