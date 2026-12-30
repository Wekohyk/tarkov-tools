// Command tarkov-toolbox serves the personal reference site.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"syscall"
	"time"

	"tarkov-toolbox/internal/app"
	"tarkov-toolbox/internal/db"
	"tarkov-toolbox/internal/tarkovdev"
)

const defaultAddr = "127.0.0.1:8080"

func defaultDB() string {
	root, err := os.UserConfigDir()
	if err != nil {
		return filepath.Join("data", "tarkov-toolbox.db")
	}
	return filepath.Join(root, "tarkov-toolbox", "tarkov-toolbox.db")
}

func address(addr string, explicit, lan bool) (string, error) {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return "", err
	}
	if lan && (!explicit || host == "") {
		host = "0.0.0.0"
	}
	return net.JoinHostPort(host, port), nil
}

func accessURLs(addr *net.TCPAddr) []string {
	port := strconv.Itoa(addr.Port)
	url := func(ip string) string { return "http://" + net.JoinHostPort(ip, port) }
	if !addr.IP.IsUnspecified() {
		return []string{url(addr.IP.String())}
	}
	out := []string{url("127.0.0.1")}
	interfaces, _ := net.InterfaceAddrs()
	for _, v := range interfaces {
		n, ok := v.(*net.IPNet)
		if !ok {
			continue
		}
		ip := n.IP.To4()
		if ip == nil || ip.IsLoopback() || ip.IsUnspecified() || ip.IsMulticast() {
			continue
		}
		if u := url(ip.String()); !slices.Contains(out, u) {
			out = append(out, u)
		}
	}
	slices.Sort(out[1:])
	return out
}

func openBrowser(url string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", url)
	case "windows":
		cmd = exec.Command("cmd", "/c", "start", "", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go cmd.Wait()
	return nil
}

func run() error {
	addr := flag.String("addr", defaultAddr, "监听地址与端口")
	lan := flag.Bool("lan", false, "允许局域网访问")
	token := flag.String("token", "", "访问令牌（建议在局域网使用）")
	database := flag.String("db", defaultDB(), "SQLite 文件路径")
	open := flag.Bool("open", false, "启动后打开默认浏览器")
	flag.Parse()
	explicit := false
	flag.Visit(func(f *flag.Flag) {
		if f.Name == "addr" {
			explicit = true
		}
	})
	bind, err := address(*addr, explicit, *lan)
	if err != nil {
		return err
	}
	network := "tcp"
	if host, _, _ := net.SplitHostPort(bind); net.ParseIP(host).To4() != nil {
		// Keep an IPv4 wildcard on IPv4 even on dual-stack hosts.
		network = "tcp4"
	}
	listener, err := net.Listen(network, bind)
	if err != nil {
		return err
	}
	defer listener.Close()
	store, err := db.Open(*database)
	if err != nil {
		return err
	}
	defer store.Close()
	tcp := listener.Addr().(*net.TCPAddr)
	urls := accessURLs(tcp)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	handler, err := app.New(store, tarkovdev.New(store, "", nil), app.Config{Token: *token, URLs: urls, Lifetime: ctx})
	if err != nil {
		return err
	}
	srv := http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second,
		BaseContext: func(net.Listener) context.Context { return ctx }}
	done := make(chan error, 1)
	go func() { done <- srv.Serve(listener) }()
	for _, url := range urls {
		fmt.Println("塔科夫工具箱", url)
	}
	if !tcp.IP.IsLoopback() && *token == "" {
		log.Println("当前未启用访问令牌，网络内可访问此端口的人都能读写个人资料。")
	}
	if *open {
		if err = openBrowser(urls[0]); err != nil {
			log.Println("无法自动打开浏览器，请使用上方地址。")
		}
	}
	select {
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err = srv.Shutdown(shutdown); err != nil {
			return err
		}
		err = <-done
	case err = <-done:
	}
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
