//go:build windows

package git

import (
	"os/exec"
	"syscall"
)

// hideWindow prevents flashing console windows when running git from a Windows GUI process.
func hideWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
}
