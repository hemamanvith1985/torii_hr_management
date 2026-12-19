"use client";

import React from "react";
import { useParams } from "next/navigation";
import { EmployeeFormView } from "@/components/EmployeeFormView";

export default function EditEmployeePage() {
  const { id } = useParams<{ id: string }>();
  return <EmployeeFormView mode="Edit" empId={id} />;
}
