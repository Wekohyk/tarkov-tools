package main

import (
	"net"
	"strings"
	"testing"
)

func TestBindAddress(t *testing.T) {
	for _, tc := range []struct {
		arg           string
		explicit, lan bool
		want          string
	}{
		{defaultAddr, false, false, "127.0.0.1:8080"}, {defaultAddr, false, true, "0.0.0.0:8080"},
		{defaultAddr, true, true, defaultAddr}, {"192.168.1.3:9040", true, true, "192.168.1.3:9040"},
		{":9010", true, true, "0.0.0.0:9010"}, {"[::1]:9090", true, true, "[::1]:9090"},
	} {
		got, err := address(tc.arg, tc.explicit, tc.lan)
		if err != nil || got != tc.want {
			t.Errorf("%+v: %q %v", tc, got, err)
		}
	}
	if _, err := address("bad", true, true); err == nil {
		t.Fatal("bad address accepted")
	}
}

func TestURLs(t *testing.T) {
	for _, ip := range []string{"127.0.0.1", "192.168.1.50", "::1"} {
		urls := accessURLs(&net.TCPAddr{IP: net.ParseIP(ip), Port: 9091})
		if len(urls) != 1 || urls[0] != "http://"+net.JoinHostPort(ip, "9091") {
			t.Fatal(urls)
		}
	}
	urls := accessURLs(&net.TCPAddr{IP: net.IPv4zero, Port: 9123})
	if urls[0] != "http://127.0.0.1:9123" {
		t.Fatal(urls)
	}
	for _, u := range urls {
		if !strings.HasSuffix(u, ":9123") {
			t.Fatal(u)
		}
	}
}
