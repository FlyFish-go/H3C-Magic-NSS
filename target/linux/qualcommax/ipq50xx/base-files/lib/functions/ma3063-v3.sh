# SPDX-License-Identifier: GPL-2.0-only

ma3063_v3_valid_mac() {
	[ "${#1}" -eq 17 ] || return 1
	case "$1" in
		00:00:00:00:00:00|?[13579bdf]:*) return 1 ;;
	esac
	return 0
}

ma3063_v3_base_mac() {
	local mac

	mac=$(mtd_get_mac_ascii 0:appsblenv ethaddr)
	ma3063_v3_valid_mac "$mac" || mac=$(mtd_get_mac_binary 0:art 0x0)
	ma3063_v3_valid_mac "$mac" || return 1
	echo "$mac"
}

ma3063_v3_wifi_mac() {
	local base mac

	base=$(ma3063_v3_base_mac) || return 1
	if [ "$1" = 5 ]; then
		macaddr_add "$base" 2
		return
	fi

	# Some V3 units repeat the base address at ART offset 6.
	# Keep a dedicated address unless it overlaps WAN, LAN or 5 GHz.
	mac=$(mtd_get_mac_binary 0:art 0x6)
	if ma3063_v3_valid_mac "$mac" && [ "$mac" != "$base" ] &&
	   [ "$mac" != "$(macaddr_add "$base" 1)" ] &&
	   [ "$mac" != "$(macaddr_add "$base" 2)" ]; then
		echo "$mac"
	else
		macaddr_add "$base" 3
	fi
}
