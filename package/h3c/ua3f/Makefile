# UA3F, HTTP User-Agent rewriting proxy (https://github.com/SunBK201/UA3F),
# packaged from the release tarball. Upstream's openwrt/ directory carries the
# init script, LuCI pages and translation; the dependencies are the nftables
# (fw4) ones of this tree instead of upstream's iptables list. About 16 MB.

include $(TOPDIR)/rules.mk

PKG_NAME:=UA3F
PKG_VERSION:=3.7.0
PKG_RELEASE:=1

PKG_SOURCE:=$(PKG_NAME)-$(PKG_VERSION).tar.gz
PKG_SOURCE_URL:=https://codeload.github.com/SunBK201/UA3F/tar.gz/v$(PKG_VERSION)?
PKG_HASH:=744efcab526b06ca7852776ffcd2623453f560e575b1bad452b714e56413a4c4

PKG_LICENSE:=GPL-3.0-only
PKG_LICENSE_FILES:=LICENSE

PKG_BUILD_DEPENDS:=golang/host luci-base/host
PKG_BUILD_PARALLEL:=1
PKG_BUILD_FLAGS:=no-mips16

GO_PKG:=github.com/sunbk201/ua3f
GO_PKG_BUILD_PKG:=github.com/sunbk201/ua3f
GO_PKG_LDFLAGS_X:=main.appVersion=v$(PKG_VERSION)

include $(INCLUDE_DIR)/package.mk
include $(TOPDIR)/feeds/packages/lang/golang/golang-package.mk

define Package/ua3f
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=Web Servers/Proxies
  TITLE:=Advanced HTTP rewriting proxy
  URL:=https://github.com/SunBK201/UA3F
  DEPENDS:=$(GO_ARCH_DEPENDS) +luci-compat +kmod-nft-tproxy +kmod-nft-queue \
	+kmod-nft-socket +kmod-nf-conntrack-netlink
endef

define Package/ua3f/description
  Rewrites the HTTP User-Agent and other headers of LAN traffic (TPROXY,
  REDIRECT or NFQUEUE), with optional TTL / IP ID / TCP timestamp rewriting.
endef

define Package/ua3f/conffiles
/etc/config/ua3f
endef

define Build/Compile
	$(call GoPackage/Build/Compile)
	$(STAGING_DIR_HOSTPKG)/bin/po2lmo $(PKG_BUILD_DIR)/openwrt/po/zh_cn/ua3f.po \
		$(PKG_BUILD_DIR)/ua3f.zh-cn.lmo
endef

define Package/ua3f/install
	$(INSTALL_DIR) $(1)/usr/bin
	$(INSTALL_BIN) $(GO_PKG_BUILD_BIN_DIR)/ua3f $(1)/usr/bin/ua3f
	$(INSTALL_DIR) $(1)/etc/config $(1)/etc/init.d $(1)/etc/uci-defaults
	$(INSTALL_CONF) $(PKG_BUILD_DIR)/openwrt/files/ua3f.conf $(1)/etc/config/ua3f
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/openwrt/files/ua3f.init $(1)/etc/init.d/ua3f
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/openwrt/files/uci-defaults $(1)/etc/uci-defaults/luci-ua3f
	$(INSTALL_DIR) $(1)/usr/lib/lua/luci/i18n
	$(INSTALL_DATA) $(PKG_BUILD_DIR)/ua3f.zh-cn.lmo $(1)/usr/lib/lua/luci/i18n/
	$(CP) $(PKG_BUILD_DIR)/openwrt/luasrc/* $(1)/usr/lib/lua/luci/
	$(CP) $(PKG_BUILD_DIR)/openwrt/htdocs/* $(1)/
endef

define Package/ua3f/postrm
#!/bin/sh
uci -q set ua3f.enabled.enabled=0
uci -q commit ua3f
endef

$(eval $(call GoBinPackage,ua3f))
$(eval $(call BuildPackage,ua3f))
