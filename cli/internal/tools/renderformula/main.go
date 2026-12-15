package main

import (
	"bufio"
	"bytes"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"text/template"
)

const releaseAssetBaseURL = "https://github.com/conn-castle/agent-outbox/releases/download"

var (
	stableTagPattern = regexp.MustCompile(`^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`)
	sha256Pattern    = regexp.MustCompile(`^[0-9a-f]{64}$`)
	formulaTemplate  = template.Must(template.New("formula").Parse(`class AgentOutbox < Formula
  desc "Command-line client for agent-prepared work"
  homepage "https://agent-outbox.dev/"
  license :cannot_represent # PolyForm Perimeter 1.0.1

  on_macos do
    on_arm do
      url "{{ .ReleaseBaseURL }}/agent-outbox_{{ .Version }}_darwin_arm64.tar.gz"
      sha256 "{{ .DarwinARM64SHA }}"
    end

    on_intel do
      url "{{ .ReleaseBaseURL }}/agent-outbox_{{ .Version }}_darwin_amd64.tar.gz"
      sha256 "{{ .DarwinAMD64SHA }}"
    end
  end

  on_linux do
    on_arm do
      url "{{ .ReleaseBaseURL }}/agent-outbox_{{ .Version }}_linux_arm64.tar.gz"
      sha256 "{{ .LinuxARM64SHA }}"
    end

    on_intel do
      url "{{ .ReleaseBaseURL }}/agent-outbox_{{ .Version }}_linux_amd64.tar.gz"
      sha256 "{{ .LinuxAMD64SHA }}"
    end
  end

  def install
    bin.install "agent-outbox"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/agent-outbox version")
  end
end
`))
)

type formulaData struct {
	Version        string
	ReleaseBaseURL string
	DarwinARM64SHA string
	DarwinAMD64SHA string
	LinuxARM64SHA  string
	LinuxAMD64SHA  string
}

func main() {
	os.Exit(run(os.Args, os.Stderr))
}

func run(args []string, errOut io.Writer) int {
	if len(args) != 4 {
		fmt.Fprintf(errOut, "Usage: %s <output-formula> <release-tag> <checksums-file>\n", args[0])
		return 64
	}

	outputPath := args[1]
	tag := args[2]
	checksumsPath := args[3]
	if !stableTagPattern.MatchString(tag) {
		fmt.Fprintf(errOut, "release tag must be a stable vX.Y.Z tag: %s\n", tag)
		return 64
	}

	checksums, err := readChecksums(checksumsPath)
	if err != nil {
		fmt.Fprintf(errOut, "read checksums %s: %v\n", checksumsPath, err)
		return 1
	}

	version := strings.TrimPrefix(tag, "v")
	assetNames := []string{
		"agent-outbox_" + version + "_darwin_arm64.tar.gz",
		"agent-outbox_" + version + "_darwin_amd64.tar.gz",
		"agent-outbox_" + version + "_linux_arm64.tar.gz",
		"agent-outbox_" + version + "_linux_amd64.tar.gz",
	}
	for _, name := range assetNames {
		checksum, ok := checksums[name]
		if !ok {
			fmt.Fprintf(errOut, "required checksum is missing from %s: %s\n", checksumsPath, name)
			return 1
		}
		if !sha256Pattern.MatchString(checksum) {
			fmt.Fprintf(errOut, "checksum for %s is not a lowercase SHA-256: %s\n", name, checksum)
			return 1
		}
	}

	data := formulaData{
		Version:        version,
		ReleaseBaseURL: releaseAssetBaseURL + "/" + tag,
		DarwinARM64SHA: checksums[assetNames[0]],
		DarwinAMD64SHA: checksums[assetNames[1]],
		LinuxARM64SHA:  checksums[assetNames[2]],
		LinuxAMD64SHA:  checksums[assetNames[3]],
	}

	var rendered bytes.Buffer
	if err := formulaTemplate.Execute(&rendered, data); err != nil {
		fmt.Fprintf(errOut, "render formula: %v\n", err)
		return 1
	}
	if err := writeFileAtomic(outputPath, rendered.Bytes(), 0o644); err != nil {
		fmt.Fprintf(errOut, "write formula %s: %v\n", outputPath, err)
		return 1
	}
	return 0
}

func readChecksums(path string) (map[string]string, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()

	checksums := map[string]string{}
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		fields := strings.Fields(scanner.Text())
		if len(fields) < 2 {
			continue
		}
		name := strings.TrimPrefix(strings.TrimPrefix(fields[1], "*"), "./")
		if _, exists := checksums[name]; exists {
			return nil, fmt.Errorf("duplicate checksum entry for %s", name)
		}
		checksums[name] = fields[0]
	}
	if err := scanner.Err(); err != nil {
		return nil, err
	}
	return checksums, nil
}

func writeFileAtomic(path string, data []byte, mode os.FileMode) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}

	tmp, err := os.CreateTemp(dir, "."+filepath.Base(path)+".tmp-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Chmod(mode); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		return err
	}
	cleanup = false
	return nil
}
