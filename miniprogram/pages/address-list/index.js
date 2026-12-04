const addressService = require("../../services/address");
const { withTimeout } = require("../../utils/timeout");

Page({
  data: {
    addresses: [],
    loading: true,
    hasLoaded: false,
    error: "",
    actionPending: false,
    actionSlow: false
  },
  onLoad(options) {
    this.selectMode = options.mode === "select";
  },
  onShow() {
    this.loadAddresses();
  },
  onUnload() {
    clearTimeout(this.actionTimer);
  },
  watchAction() {
    clearTimeout(this.actionTimer);
    this.setData({ actionSlow: false });
    this.actionTimer = setTimeout(() => this.setData({ actionSlow: true }), 12000);
  },
  finishAction() {
    clearTimeout(this.actionTimer);
    this.setData({ actionPending: false, actionSlow: false });
  },
  loadAddresses() {
    const requestId = (this.addressLoadRequestId || 0) + 1;
    this.addressLoadRequestId = requestId;
    const silent = this.data.hasLoaded;
    this.setData({ loading: !silent, error: "" });
    return withTimeout(addressService.getAddresses(), 12000).then((result) => {
      if (requestId !== this.addressLoadRequestId) return;
      this.setData({ addresses: result.list || [], loading: false, hasLoaded: true, error: "" });
    }).catch(() => {
      if (requestId !== this.addressLoadRequestId) return;
      this.setData({ loading: false, error: "加载失败，请稍后重试" });
    });
  },
  addAddress() {
    if (this.data.actionPending) return;
    wx.navigateTo({ url: "/pages/address-edit/index" });
  },
  chooseAddress(event) {
    if (!this.selectMode || this.data.actionPending) {
      return;
    }
    addressService.setSelectedAddressId(event.currentTarget.dataset.id);
    wx.navigateBack();
  },
  editAddress(event) {
    if (this.data.actionPending) return;
    wx.navigateTo({ url: "/pages/address-edit/index?id=" + event.currentTarget.dataset.id });
  },
  setDefault(event) {
    if (this.data.actionPending) return;
    const addressId = event.currentTarget.dataset.id;
    this.setData({ actionPending: true });
    this.watchAction();
    return addressService.setDefaultAddress(addressId).then(() => this.loadAddresses()).catch(() => {
      wx.showToast({ title: "结果待核对，请稍后刷新", icon: "none" });
      return this.loadAddresses();
    }).finally(() => this.finishAction());
  },
  deleteAddress(event) {
    if (this.data.actionPending) return;
    const addressId = event.currentTarget.dataset.id;
    this.setData({ actionPending: true });
    wx.showModal({
      title: "删除地址",
      content: "确定删除该收货地址吗？",
      success: (result) => {
        if (!result.confirm) {
          this.setData({ actionPending: false });
          return;
        }
        this.watchAction();
        addressService.deleteAddress(addressId).then(() => {
          return this.loadAddresses();
        }).catch(() => {
          wx.showToast({ title: "结果待核对，请稍后刷新", icon: "none" });
          return this.loadAddresses();
        }).finally(() => this.finishAction());
      },
      fail: () => this.setData({ actionPending: false })
    });
  }
});
