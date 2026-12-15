package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const (
	darwinARM64SHA = "1111111111111111111111111111111111111111111111111111111111111111"
	darwinAMD64SHA = "2222222222222222222222222222222222222222222222222222222222222222"
	linuxARM64SHA  = "3333333333333333333333333333333333333333333333333333333333333333"
	linuxAMD64SHA  = "4444444444444444444444444444444444444444444444444444444444444444"
)

func TestRunRendersStableFormulaFromReleaseChecksums(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	checksumsPath := filepath.Join(dir, "checksums.txt")
	outputPath := filepath.Join(dir, "homebrew", "Formula", "agent-outbox.rb")
	checksums := strings.Join([]string{
		linuxAMD64SHA + "  agent-outbox_1.2.3_linux_amd64.tar.gz",
		darwinARM64SHA + " *./agent-outbox_1.2.3_darwin_arm64.tar.gz",
		linuxARM64SHA + "  agent-outbox_1.2.3_linux_arm64.tar.gz",
		darwinAMD64SHA + "  agent-outbox_1.2.3_darwin_amd64.tar.gz",
	}, "\n") + "\n"
	if err := os.WriteFile(checksumsPath, []byte(checksums), 0o600); err != nil {
		t.Fatal(err)
	}

	var errOut bytes.Buffer
	if code := run([]string{"renderformula", outputPath, "v1.2.3", checksumsPath}, &errOut); code != 0 {
		t.Fatalf("run returned %d: %s", code, errOut.String())
	}
	content, err := os.ReadFile(outputPath)
	if err != nil {
		t.Fatal(err)
	}

	for platform, digest := range map[string]string{
		"darwin_arm64": darwinARM64SHA, "darwin_amd64": darwinAMD64SHA,
		"linux_arm64": linuxARM64SHA, "linux_amd64": linuxAMD64SHA,
	} {
		want := `url "https://github.com/conn-castle/agent-outbox/releases/download/v1.2.3/agent-outbox_1.2.3_` + platform + `.tar.gz"
      sha256 "` + digest + `"`
		if !strings.Contains(string(content), want) {
			t.Errorf("wrong URL or checksum for %s: %s", platform, content)
		}
	}
	for _, want := range []string{`class AgentOutbox < Formula`, `bin.install "agent-outbox"`} {
		if !strings.Contains(string(content), want) {
			t.Errorf("missing %s", want)
		}
	}
}

func TestRunRejectsInvalidInputsWithoutWritingFormula(t *testing.T) {
	t.Parallel()
	validChecksums := strings.Join([]string{
		darwinARM64SHA + "  agent-outbox_1.2.3_darwin_arm64.tar.gz",
		darwinAMD64SHA + "  agent-outbox_1.2.3_darwin_amd64.tar.gz",
		linuxARM64SHA + "  agent-outbox_1.2.3_linux_arm64.tar.gz",
		linuxAMD64SHA + "  agent-outbox_1.2.3_linux_amd64.tar.gz",
	}, "\n") + "\n"

	tests := []struct {
		name      string
		tag       string
		checksums string
		wantCode  int
		wantErr   string
	}{
		{name: "prerelease tag", tag: "v1.2.3-rc.1", checksums: validChecksums, wantCode: 64, wantErr: "stable vX.Y.Z"},
		{name: "missing architecture", tag: "v1.2.3", checksums: strings.ReplaceAll(validChecksums, linuxAMD64SHA+"  agent-outbox_1.2.3_linux_amd64.tar.gz\n", ""), wantCode: 1, wantErr: "required checksum is missing"},
		{name: "invalid checksum", tag: "v1.2.3", checksums: strings.Replace(validChecksums, darwinARM64SHA, "not-a-checksum", 1), wantCode: 1, wantErr: "not a lowercase SHA-256"},
		{name: "duplicate entry", tag: "v1.2.3", checksums: validChecksums + darwinARM64SHA + "  agent-outbox_1.2.3_darwin_arm64.tar.gz\n", wantCode: 1, wantErr: "duplicate checksum entry"},
	}

	for _, test := range tests {
		test := test
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()
			dir := t.TempDir()
			checksumsPath := filepath.Join(dir, "checksums.txt")
			outputPath := filepath.Join(dir, "Formula", "agent-outbox.rb")
			if err := os.WriteFile(checksumsPath, []byte(test.checksums), 0o600); err != nil {
				t.Fatal(err)
			}

			var errOut bytes.Buffer
			if code := run([]string{"renderformula", outputPath, test.tag, checksumsPath}, &errOut); code != test.wantCode {
				t.Fatalf("run returned %d, want %d: %s", code, test.wantCode, errOut.String())
			}
			if !strings.Contains(errOut.String(), test.wantErr) {
				t.Fatalf("stderr %q does not contain %q", errOut.String(), test.wantErr)
			}
			if _, err := os.Stat(outputPath); !os.IsNotExist(err) {
				t.Fatalf("output should not exist after failure, stat error: %v", err)
			}
		})
	}
}
