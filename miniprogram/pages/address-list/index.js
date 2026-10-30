const addressService = require("../../services/address");

Page({
  data: {
    addresses: [],
    loading: true,
    hasLoaded: false,
    error: ""
  },
  onLoad(options) {
    this.selectMode = options.mode === "select";
  },
  onShow() {
    this.loadAddresses();
  },
  loadAddresses() {
    if (this.addressLoadPromise) return this.addressLoadPromise;
    const silent = this.data.hasLoaded;
    if (!silent) this.setData({ loading: true, error: "" });
    this.addressLoadPromise = addressService.getAddresses().then((result) => {
      this.setData({ addresses: result.list || [], loading: false, hasLoaded: true, error: "" });
    }).catch(() => {
      this.setData({ loading: false, error: "加载失败，请稍后重试" });
    }).finally(() => {
      this.addressLoadPromise = null;
    });
    return this.addressLoadPromise;
  },
  addAddress() {
    wx.navigateTo({ url: "/pages/address-edit/index" });
  },
  chooseAddress(event) {
    if (!this.selectMode) {
      return;
    }
    addressService.setSelectedAddressId(event.currentTarget.dataset.id);
    wx.navigateBack();
  },
  editAddress(event) {
    wx.navigateTo({ url: "/pages/address-edit/index?id=" + event.currentTarget.dataset.id });
  },
  setDefault(event) {
    const addressId = event.currentTarget.dataset.id;
    addressService.setDefaultAddress(addressId).then(() => {
      this.loadAddresses();
    }).catch((error) => {
      wx.showToast({ title: error.message || "设置失败", icon: "none" });
    });
  },
  deleteAddress(event) {
    const addressId = event.currentTarget.dataset.id;
    wx.showModal({
      title: "删除地址",
      content: "确定删除该收货地址吗？",
      success: (result) => {
        if (!result.confirm) {
          return;
        }
        addressService.deleteAddress(addressId).then(() => {
          this.loadAddresses();
        }).catch((error) => {
          wx.showToast({ title: error.message || "删除失败", icon: "none" });
        });
      }
    });
  }
});
