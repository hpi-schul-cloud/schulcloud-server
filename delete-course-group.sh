#!/bin/bash

# DELETE Course Group Request
# This script sends a DELETE request to remove a course group and its associated topics
# Usage: ./delete-course-group.sh <GROUP_ID> [JWT_TOKEN]

set -e

# Default values (only GROUP_ID is needed, not COURSE_ID)
GROUP_ID="${1:-6b16919418bf151a22d09304}"
JWT_TOKEN="${2:-eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJhY2NvdW50SWQiOiIwMDAwZDIyNTgxNmFiYmE1ODQ3MTRjOWQiLCJ1c2VySWQiOiIwMDAwZDIyNDgxNmFiYmE1ODQ3MTRjOWMiLCJzY2hvb2xJZCI6IjVmMjk4N2UwMjA4MzQxMTRiOGVmZDZmOCIsInJvbGVzIjpbIjAwMDBkMTg2ODE2YWJiYTU4NDcxNGM5OSJdLCJpc1NlcnZpY2VBY2NvdW50IjpmYWxzZSwic3VwcG9ydCI6ZmFsc2UsImlzRXh0ZXJuYWxVc2VyIjpmYWxzZSwiaWF0IjoxNzk2NjQyMDQ4LCJleHAiOjE3OTkyMzQwNDgsImF1ZCI6ImxvY2FsaG9zdCIsImlzcyI6ImxvY2FsaG9zdCIsInN1YiI6IjAwMDBkMjI1ODE2YWJiYTU4NDcxNGM5ZCIsImp0aSI6ImE3OTIzMDRlLWE2ZjEtNGNhYS05NWM1LWYzZGZhM2RiOTg4YiJ9.HITyUvosJP-4hXgwmrRN4055e4WJif_2P1n2r0HEeqyyeXD1YKk8dWf3YgiAbxN4PzE7gUuI6PjCz6UB6khJB1OLoSYwLQyDj8MCvWuRP3KLom71Iv-iHNu_oKHz0TpblHebOl2PLUdJg-4m2W3HoufDuCCR_BoUpPR0Vbl4fVaKqCqS0D6LJcL8u2pwJo6iL9mEljGsk_tSGMeLn3GpbtzdJ6ohPcYvt7OGOkmnZaTMYkZxX8fshZHQ96jSYVh6aU3af4tCC6JwcYKUV__s1Zzrx11HqALUDBfYD3FqeH_GCIgMBx1E6wTlKiFXwm_Aa4WI0eIjnaijKQGysMWptqm4nl31deFw3_uHuHQsOedHytetcgaEI5VFR7xqfrrHqDYVXjYkMHcQlU-TQZErkL91Yq1wn_sn1JslbsQSsezkqCpfvnkhk5nfVeIrtBQG8zNK0id6h79MjXeWYOEL-8PPMK7GLHdHV1zhcv7MczglE_I7jO6CuRAwBLZeVMeUF27ft-5hX-EKS_nYTQEOSsM2NArK92WVItlrjKl4rKACOuQx7aCqfN9O-P2clFwq-k0vLUy3ffyO7Ds9zMkH61Sn_k8ra5hAmj4smFQvGDVFb3j9M771Wa4sBvrf1syQ33cIsIkmlMY-jSpdUoic2k2cQ47xE7w52767KmchywA}"

echo "========================================"
echo "DELETE Course Group Request"
echo "========================================"
echo "Group ID: $GROUP_ID"
echo "API URL: http://localhost:3030/courseGroups/$GROUP_ID"
echo "========================================"
echo ""

# Send the request with verbose output
curl -X DELETE "http://localhost:3030/courseGroups/$GROUP_ID" \
  -H "Authorization: Bearer $JWT_TOKEN" \
  -H "Content-Type: application/json" \
  -v

echo ""
echo "========================================"
echo "Request completed"
echo "========================================"
