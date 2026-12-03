import React from 'react';
import { Select } from 'antd';

export interface ProSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface ProSelectProps {
  value: string | undefined;
  onChange: (value: string) => void;
  options: ProSelectOption[];
  placeholder?: string;
  compact?: boolean;
  dock?: boolean;
  searchable?: boolean;
  title?: string;
  style?: React.CSSProperties;
  disabled?: boolean;
  ariaLabel?: string;
}

const ProSelect: React.FC<ProSelectProps> = ({
  value,
  onChange,
  options,
  placeholder,
  compact = false,
  dock = false,
  searchable,
  title,
  style,
  disabled = false,
  ariaLabel
}) => {
  const enableSearch = searchable ?? options.length >= 8;
  const hasEmptyOption = options.some((opt) => opt.value === '');
  const resolvedValue =
    value === '' && placeholder && !hasEmptyOption ? undefined : value;

  const rootClassNames = ['pro-antd-select'];
  if (compact) rootClassNames.push('pro-antd-select--compact');
  if (dock) rootClassNames.push('pro-antd-select--dock');

  return (
    <Select
      size="small"
      className={rootClassNames.join(' ')}
      classNames={{ popup: { root: 'pro-antd-select-dropdown' } }}
      popupMatchSelectWidth={false}
      value={resolvedValue}
      placeholder={placeholder}
      options={options}
      disabled={disabled}
      showSearch={enableSearch}
      optionFilterProp="label"
      filterOption={
        enableSearch
          ? (input, option) =>
              String(option?.label ?? '')
                .toLowerCase()
                .replace(/\s+/g, '')
                .includes(input.trim().toLowerCase().replace(/\s+/g, ''))
          : undefined
      }
      title={title}
      aria-label={ariaLabel}
      style={style}
      onChange={(next) => onChange(next == null ? '' : String(next))}
    />
  );
};

export default ProSelect;
