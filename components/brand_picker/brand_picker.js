// components/brand_picker/brand_picker.js
// 选品牌弹层（自带 van-popup）：弹出后可以输入首字母筛选，点一项选中。
//   属性：show 是否显示；title 标题；brands 品牌列表（每项要有 displayedName、brand_name、chinese_name）；
//        selected 当前已选的品牌文字（displayedName），列表里那一项打勾；allowAdd 列表末尾是否带「＋ 新增品牌」。
//   事件：select { index, name } index 是它在 brands 里的位置（筛选之后也是原位置）；add；close。
//   显示与否由页面说了算：收到 select / add / close 后页面自己把 show 设回 false。
const { filterBrandOptions } = require('../../utils/brand_filter.js');

// 等同批 setData 里的 brands / selected 先落到 properties 再取
function defer(fn) {
  if (typeof wx !== 'undefined' && wx.nextTick) wx.nextTick(fn);
  else setTimeout(fn, 0);
}

Component({
  properties: {
    show: {
      type: Boolean,
      value: false,
      observer(v) {
        if (v) defer(() => this._open());
        else this.setData({ focus: false });
      },
    },
    title: { type: String, value: '选择品牌' },
    brands: { type: Array, value: [] },
    selected: { type: String, value: '' },
    allowAdd: { type: Boolean, value: false },
  },
  data: {
    keyword: '',
    rows: [],
    focus: false,
  },
  methods: {
    _rows(keyword) {
      const selected = this.data.selected || '';
      return filterBrandOptions(this.data.brands, keyword)
        .map((r) => ({ index: r.index, name: r.name, picked: !!selected && r.name === selected }));
    },
    _open() {
      this.setData({ keyword: '', rows: this._rows(''), focus: false });
      // 等弹出动画走完再把光标放进输入框，键盘随之弹起
      setTimeout(() => { if (this.data.show) this.setData({ focus: true }); }, 300);
    },
    onInput(e) {
      const keyword = e.detail.value;
      this.setData({ keyword, rows: this._rows(keyword) });
    },
    onClear() {
      this.setData({ keyword: '', rows: this._rows('') });
    },
    onPick(e) {
      const index = Number(e.currentTarget.dataset.index);
      const brand = (this.data.brands || [])[index];
      if (!brand) return;
      this.triggerEvent('select', { index, name: brand.displayedName });
    },
    onAdd() {
      this.triggerEvent('add');
    },
    onClose() {
      this.triggerEvent('close');
    },
  },
});
