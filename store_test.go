package main

import (
	"fmt"
	"testing"
)

func TestListItemsOffset(t *testing.T) {
	store, err := openStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	user, err := store.CreateUser("jeffery", "hash", true)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 12; i++ {
		ts := fmt.Sprintf("2026-01-01T00:00:%02dZ", i)
		it := &Item{
			ID: fmt.Sprintf("item%02d", i), OwnerID: user.ID, Type: "text",
			Title: fmt.Sprintf("item %d", i), Body: "x", Mime: "text/plain",
			Size: 1, SHA256: fmt.Sprintf("sha%02d", i), CreatedAt: ts, UpdatedAt: ts,
		}
		if err := store.CreateItem(it); err != nil {
			t.Fatal(err)
		}
	}

	// 首页删掉已加载的一条后，offset 从 10 变 9，下一批应从 item02 接上，不跳条目。
	items, total, err := store.ListItems(user.ID, ListFilter{
		Sort: "newest", PerPage: 10, Offset: 9, UseOffset: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if total != 12 || len(items) != 3 || items[0].ID != "item02" || items[2].ID != "item00" {
		t.Fatalf("offset list = total %d, %d items, first/last %v", total, len(items), items)
	}

	// 历史页的页码分页保持不变。
	items, _, err = store.ListItems(user.ID, ListFilter{Sort: "newest", Page: 2, PerPage: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 2 || items[0].ID != "item01" || items[1].ID != "item00" {
		t.Fatalf("page list = %v", items)
	}
}
