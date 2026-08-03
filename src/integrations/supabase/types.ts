export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      admin_alerts: {
        Row: {
          acknowledged_at: string | null
          acknowledged_by: string | null
          context: Json
          created_at: string
          id: string
          kind: string
          message: string
          severity: string
          wa_number_id: string | null
        }
        Insert: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          context?: Json
          created_at?: string
          id?: string
          kind: string
          message: string
          severity: string
          wa_number_id?: string | null
        }
        Update: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          context?: Json
          created_at?: string
          id?: string
          kind?: string
          message?: string
          severity?: string
          wa_number_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "admin_alerts_wa_number_id_fkey"
            columns: ["wa_number_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_numbers"
            referencedColumns: ["id"]
          },
        ]
      }
      bot_conversations: {
        Row: {
          context: Json
          created_at: string
          history: Json
          id: string
          last_message_at: string
          state: string
          updated_at: string
          user_id: string | null
          user_phone: string
          wa_number_id: string | null
        }
        Insert: {
          context?: Json
          created_at?: string
          history?: Json
          id?: string
          last_message_at?: string
          state?: string
          updated_at?: string
          user_id?: string | null
          user_phone: string
          wa_number_id?: string | null
        }
        Update: {
          context?: Json
          created_at?: string
          history?: Json
          id?: string
          last_message_at?: string
          state?: string
          updated_at?: string
          user_id?: string | null
          user_phone?: string
          wa_number_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bot_conversations_wa_number_id_fkey"
            columns: ["wa_number_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_numbers"
            referencedColumns: ["id"]
          },
        ]
      }
      config: {
        Row: {
          description: string | null
          key: string
          updated_at: string
          updated_by: string | null
          value: Json
        }
        Insert: {
          description?: string | null
          key: string
          updated_at?: string
          updated_by?: string | null
          value: Json
        }
        Update: {
          description?: string | null
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Relationships: []
      }
      contact_submissions: {
        Row: {
          created_at: string
          email: string
          id: string
          message: string
          name: string
        }
        Insert: {
          created_at?: string
          email: string
          id?: string
          message: string
          name: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          message?: string
          name?: string
        }
        Relationships: []
      }
      data_purge_log: {
        Row: {
          id: string
          metadata: Json | null
          purge_run_at: string
          purge_type: string
          records_affected: number
          triggered_by: string
          triggered_by_user: string | null
        }
        Insert: {
          id?: string
          metadata?: Json | null
          purge_run_at?: string
          purge_type: string
          records_affected: number
          triggered_by?: string
          triggered_by_user?: string | null
        }
        Update: {
          id?: string
          metadata?: Json | null
          purge_run_at?: string
          purge_type?: string
          records_affected?: number
          triggered_by?: string
          triggered_by_user?: string | null
        }
        Relationships: []
      }
      delivery_schedule: {
        Row: {
          ack_deadline: string | null
          ack_status: string | null
          actual_scheduled_at: string
          base_scheduled_at: string
          created_at: string
          delivered_at: string | null
          failure_reason: string | null
          id: string
          item_id: string
          item_type: Database["public"]["Enums"]["delivery_item_type"]
          retry_count: number
          session_id: string
          status: Database["public"]["Enums"]["delivery_status"]
          wa_number_id: string | null
          wasender_message_id: string | null
        }
        Insert: {
          ack_deadline?: string | null
          ack_status?: string | null
          actual_scheduled_at: string
          base_scheduled_at: string
          created_at?: string
          delivered_at?: string | null
          failure_reason?: string | null
          id?: string
          item_id: string
          item_type: Database["public"]["Enums"]["delivery_item_type"]
          retry_count?: number
          session_id: string
          status?: Database["public"]["Enums"]["delivery_status"]
          wa_number_id?: string | null
          wasender_message_id?: string | null
        }
        Update: {
          ack_deadline?: string | null
          ack_status?: string | null
          actual_scheduled_at?: string
          base_scheduled_at?: string
          created_at?: string
          delivered_at?: string | null
          failure_reason?: string | null
          id?: string
          item_id?: string
          item_type?: Database["public"]["Enums"]["delivery_item_type"]
          retry_count?: number
          session_id?: string
          status?: Database["public"]["Enums"]["delivery_status"]
          wa_number_id?: string | null
          wasender_message_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "delivery_schedule_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "delivery_schedule_wa_number_id_fkey"
            columns: ["wa_number_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_numbers"
            referencedColumns: ["id"]
          },
        ]
      }
      faqs: {
        Row: {
          answer: string
          created_at: string
          id: string
          is_active: boolean
          priority: number
          question_pattern: string
          updated_at: string
        }
        Insert: {
          answer: string
          created_at?: string
          id?: string
          is_active?: boolean
          priority?: number
          question_pattern: string
          updated_at?: string
        }
        Update: {
          answer?: string
          created_at?: string
          id?: string
          is_active?: boolean
          priority?: number
          question_pattern?: string
          updated_at?: string
        }
        Relationships: []
      }
      flashcards: {
        Row: {
          content: string
          created_at: string
          delivered: boolean
          delivered_at: string | null
          id: string
          index: number
          key_terms: Json | null
          session_id: string
          title: string | null
        }
        Insert: {
          content: string
          created_at?: string
          delivered?: boolean
          delivered_at?: string | null
          id?: string
          index: number
          key_terms?: Json | null
          session_id: string
          title?: string | null
        }
        Update: {
          content?: string
          created_at?: string
          delivered?: boolean
          delivered_at?: string | null
          id?: string
          index?: number
          key_terms?: Json | null
          session_id?: string
          title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "flashcards_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          amount_lkr: number
          billing_date: string | null
          created_at: string
          id: string
          invoice_url: string | null
          lemon_squeezy_invoice_id: string | null
          plan_name: string | null
          status: string | null
          user_id: string
        }
        Insert: {
          amount_lkr: number
          billing_date?: string | null
          created_at?: string
          id?: string
          invoice_url?: string | null
          lemon_squeezy_invoice_id?: string | null
          plan_name?: string | null
          status?: string | null
          user_id: string
        }
        Update: {
          amount_lkr?: number
          billing_date?: string | null
          created_at?: string
          id?: string
          invoice_url?: string | null
          lemon_squeezy_invoice_id?: string | null
          plan_name?: string | null
          status?: string | null
          user_id?: string
        }
        Relationships: []
      }
      messages_log: {
        Row: {
          content_preview: string | null
          direction: Database["public"]["Enums"]["message_direction"]
          id: string
          message_type: Database["public"]["Enums"]["message_type"]
          payload: Json | null
          recipient_number: string | null
          sent_at: string
          user_id: string | null
          wa_number_id: string | null
          wasender_message_id: string | null
        }
        Insert: {
          content_preview?: string | null
          direction: Database["public"]["Enums"]["message_direction"]
          id?: string
          message_type?: Database["public"]["Enums"]["message_type"]
          payload?: Json | null
          recipient_number?: string | null
          sent_at?: string
          user_id?: string | null
          wa_number_id?: string | null
          wasender_message_id?: string | null
        }
        Update: {
          content_preview?: string | null
          direction?: Database["public"]["Enums"]["message_direction"]
          id?: string
          message_type?: Database["public"]["Enums"]["message_type"]
          payload?: Json | null
          recipient_number?: string | null
          sent_at?: string
          user_id?: string | null
          wa_number_id?: string | null
          wasender_message_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "messages_log_wa_number_id_fkey"
            columns: ["wa_number_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_numbers"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_config_audit_log: {
        Row: {
          action: string
          actor_user_id: string | null
          created_at: string
          id: string
          metadata: Json
          new_config_id: string | null
          previous_config_id: string | null
        }
        Insert: {
          action: string
          actor_user_id?: string | null
          created_at?: string
          id?: string
          metadata?: Json
          new_config_id?: string | null
          previous_config_id?: string | null
        }
        Update: {
          action?: string
          actor_user_id?: string | null
          created_at?: string
          id?: string
          metadata?: Json
          new_config_id?: string | null
          previous_config_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payment_config_audit_log_new_config_id_fkey"
            columns: ["new_config_id"]
            isOneToOne: false
            referencedRelation: "payment_provider_config"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_config_audit_log_previous_config_id_fkey"
            columns: ["previous_config_id"]
            isOneToOne: false
            referencedRelation: "payment_provider_config"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_products: {
        Row: {
          created_at: string
          id: string
          internal_plan_id: string
          lemon_squeezy_product_id: string | null
          lemon_squeezy_variant_id: string
          payment_provider_config_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          internal_plan_id: string
          lemon_squeezy_product_id?: string | null
          lemon_squeezy_variant_id: string
          payment_provider_config_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          internal_plan_id?: string
          lemon_squeezy_product_id?: string | null
          lemon_squeezy_variant_id?: string
          payment_provider_config_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_products_internal_plan_id_fkey"
            columns: ["internal_plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_products_payment_provider_config_id_fkey"
            columns: ["payment_provider_config_id"]
            isOneToOne: false
            referencedRelation: "payment_provider_config"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_provider_config: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          label: string
          lemon_squeezy_api_key: string | null
          lemon_squeezy_store_id: string | null
          lemon_squeezy_webhook_secret: string | null
          provider_name: string
          store_name: string | null
          store_url: string | null
          test_mode: boolean
          updated_at: string
          uses_env_fallback: boolean
          webhook_endpoint_url: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          label: string
          lemon_squeezy_api_key?: string | null
          lemon_squeezy_store_id?: string | null
          lemon_squeezy_webhook_secret?: string | null
          provider_name?: string
          store_name?: string | null
          store_url?: string | null
          test_mode?: boolean
          updated_at?: string
          uses_env_fallback?: boolean
          webhook_endpoint_url?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          label?: string
          lemon_squeezy_api_key?: string | null
          lemon_squeezy_store_id?: string | null
          lemon_squeezy_webhook_secret?: string | null
          provider_name?: string
          store_name?: string | null
          store_url?: string | null
          test_mode?: boolean
          updated_at?: string
          uses_env_fallback?: boolean
          webhook_endpoint_url?: string | null
        }
        Relationships: []
      }
      plans: {
        Row: {
          created_at: string
          cta_text: string
          display_features: Json
          display_name: string
          display_price_label: string | null
          flashcard_poll_options: Json
          highlight_plan: boolean
          id: string
          is_active: boolean
          is_free: boolean
          lemon_squeezy_product_id: string | null
          lemon_squeezy_variant_id: string | null
          max_flashcards_per_session: number
          max_uploads_per_month: number
          max_words_to_ai: number
          plan_name: string
          price_lkr: number
          sort_order: number
          time_gap_poll_options: Json
          time_gap_randomisation_factor: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          cta_text?: string
          display_features?: Json
          display_name: string
          display_price_label?: string | null
          flashcard_poll_options?: Json
          highlight_plan?: boolean
          id?: string
          is_active?: boolean
          is_free?: boolean
          lemon_squeezy_product_id?: string | null
          lemon_squeezy_variant_id?: string | null
          max_flashcards_per_session?: number
          max_uploads_per_month?: number
          max_words_to_ai?: number
          plan_name: string
          price_lkr?: number
          sort_order?: number
          time_gap_poll_options?: Json
          time_gap_randomisation_factor?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          cta_text?: string
          display_features?: Json
          display_name?: string
          display_price_label?: string | null
          flashcard_poll_options?: Json
          highlight_plan?: boolean
          id?: string
          is_active?: boolean
          is_free?: boolean
          lemon_squeezy_product_id?: string | null
          lemon_squeezy_variant_id?: string | null
          max_flashcards_per_session?: number
          max_uploads_per_month?: number
          max_words_to_ai?: number
          plan_name?: string
          price_lkr?: number
          sort_order?: number
          time_gap_poll_options?: Json
          time_gap_randomisation_factor?: number
          updated_at?: string
        }
        Relationships: []
      }
      poll_messages: {
        Row: {
          created_at: string
          message_id: string
          message_secret: string
          options: Json
          question: string
          sender_jid: string
          to_phone: string
          wa_number_id: string
        }
        Insert: {
          created_at?: string
          message_id: string
          message_secret: string
          options: Json
          question: string
          sender_jid: string
          to_phone: string
          wa_number_id: string
        }
        Update: {
          created_at?: string
          message_id?: string
          message_secret?: string
          options?: Json
          question?: string
          sender_jid?: string
          to_phone?: string
          wa_number_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "poll_messages_wa_number_id_fkey"
            columns: ["wa_number_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_numbers"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          account_status: Database["public"]["Enums"]["account_status"]
          assigned_wa_number_id: string | null
          conversation_state: Database["public"]["Enums"]["conversation_state"]
          created_at: string
          email: string | null
          google_id: string | null
          id: string
          last_active_at: string | null
          lemon_squeezy_customer_id: string | null
          lemon_squeezy_subscription_id: string | null
          name: string | null
          past_due_grace_until: string | null
          plan_id: string | null
          plan_status: Database["public"]["Enums"]["plan_status"]
          preferred_delivery_time: string | null
          theme_preference: string
          updated_at: string
          whatsapp_number: string | null
          whatsapp_verified: boolean
        }
        Insert: {
          account_status?: Database["public"]["Enums"]["account_status"]
          assigned_wa_number_id?: string | null
          conversation_state?: Database["public"]["Enums"]["conversation_state"]
          created_at?: string
          email?: string | null
          google_id?: string | null
          id: string
          last_active_at?: string | null
          lemon_squeezy_customer_id?: string | null
          lemon_squeezy_subscription_id?: string | null
          name?: string | null
          past_due_grace_until?: string | null
          plan_id?: string | null
          plan_status?: Database["public"]["Enums"]["plan_status"]
          preferred_delivery_time?: string | null
          theme_preference?: string
          updated_at?: string
          whatsapp_number?: string | null
          whatsapp_verified?: boolean
        }
        Update: {
          account_status?: Database["public"]["Enums"]["account_status"]
          assigned_wa_number_id?: string | null
          conversation_state?: Database["public"]["Enums"]["conversation_state"]
          created_at?: string
          email?: string | null
          google_id?: string | null
          id?: string
          last_active_at?: string | null
          lemon_squeezy_customer_id?: string | null
          lemon_squeezy_subscription_id?: string | null
          name?: string | null
          past_due_grace_until?: string | null
          plan_id?: string | null
          plan_status?: Database["public"]["Enums"]["plan_status"]
          preferred_delivery_time?: string | null
          theme_preference?: string
          updated_at?: string
          whatsapp_number?: string | null
          whatsapp_verified?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "profiles_assigned_wa_number_id_fkey"
            columns: ["assigned_wa_number_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_numbers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
        ]
      }
      quizzes: {
        Row: {
          answered_at: string | null
          answered_correctly: boolean | null
          correct_index: number
          created_at: string
          delivered: boolean
          delivered_at: string | null
          explanation: string | null
          id: string
          index: number
          options: Json
          question: string
          related_flashcard_index: number | null
          session_id: string
          user_answer_index: number | null
          wasender_message_id: string | null
        }
        Insert: {
          answered_at?: string | null
          answered_correctly?: boolean | null
          correct_index: number
          created_at?: string
          delivered?: boolean
          delivered_at?: string | null
          explanation?: string | null
          id?: string
          index: number
          options: Json
          question: string
          related_flashcard_index?: number | null
          session_id: string
          user_answer_index?: number | null
          wasender_message_id?: string | null
        }
        Update: {
          answered_at?: string | null
          answered_correctly?: boolean | null
          correct_index?: number
          created_at?: string
          delivered?: boolean
          delivered_at?: string | null
          explanation?: string | null
          id?: string
          index?: number
          options?: Json
          question?: string
          related_flashcard_index?: number | null
          session_id?: string
          user_answer_index?: number | null
          wasender_message_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "quizzes_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      sessions: {
        Row: {
          completed_at: string | null
          content_filename: string | null
          content_hash: string | null
          content_title: string | null
          content_type: Database["public"]["Enums"]["session_content_type"]
          content_url: string | null
          created_at: string
          failure_reason: string | null
          flashcard_count_requested: number | null
          id: string
          markdown_purged_at: string | null
          plan_at_creation: string | null
          recall_name: string | null
          recall_name_normalized: string | null
          status: Database["public"]["Enums"]["session_status"]
          time_gap_randomisation_factor: number | null
          time_gap_selected_minutes: number | null
          transcript_full: string | null
          transcript_truncated: string | null
          updated_at: string
          user_id: string
          word_count_full: number | null
          word_count_limit: number | null
          word_count_sent_to_ai: number | null
        }
        Insert: {
          completed_at?: string | null
          content_filename?: string | null
          content_hash?: string | null
          content_title?: string | null
          content_type: Database["public"]["Enums"]["session_content_type"]
          content_url?: string | null
          created_at?: string
          failure_reason?: string | null
          flashcard_count_requested?: number | null
          id?: string
          markdown_purged_at?: string | null
          plan_at_creation?: string | null
          recall_name?: string | null
          recall_name_normalized?: string | null
          status?: Database["public"]["Enums"]["session_status"]
          time_gap_randomisation_factor?: number | null
          time_gap_selected_minutes?: number | null
          transcript_full?: string | null
          transcript_truncated?: string | null
          updated_at?: string
          user_id: string
          word_count_full?: number | null
          word_count_limit?: number | null
          word_count_sent_to_ai?: number | null
        }
        Update: {
          completed_at?: string | null
          content_filename?: string | null
          content_hash?: string | null
          content_title?: string | null
          content_type?: Database["public"]["Enums"]["session_content_type"]
          content_url?: string | null
          created_at?: string
          failure_reason?: string | null
          flashcard_count_requested?: number | null
          id?: string
          markdown_purged_at?: string | null
          plan_at_creation?: string | null
          recall_name?: string | null
          recall_name_normalized?: string | null
          status?: Database["public"]["Enums"]["session_status"]
          time_gap_randomisation_factor?: number | null
          time_gap_selected_minutes?: number | null
          transcript_full?: string | null
          transcript_truncated?: string | null
          updated_at?: string
          user_id?: string
          word_count_full?: number | null
          word_count_limit?: number | null
          word_count_sent_to_ai?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "sessions_plan_at_creation_fkey"
            columns: ["plan_at_creation"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          billing_status: string
          cancel_at_period_end: boolean
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          environment: string
          id: string
          lemon_squeezy_customer_id: string
          lemon_squeezy_order_id: string | null
          lemon_squeezy_subscription_id: string
          lemon_squeezy_variant_id: string | null
          payment_failed_at: string | null
          payment_provider_config_id: string | null
          plan_id: string | null
          portal_url: string | null
          scheduled_change_at: string | null
          scheduled_plan_id: string | null
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          billing_status?: string
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          environment?: string
          id?: string
          lemon_squeezy_customer_id: string
          lemon_squeezy_order_id?: string | null
          lemon_squeezy_subscription_id: string
          lemon_squeezy_variant_id?: string | null
          payment_failed_at?: string | null
          payment_provider_config_id?: string | null
          plan_id?: string | null
          portal_url?: string | null
          scheduled_change_at?: string | null
          scheduled_plan_id?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          billing_status?: string
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          environment?: string
          id?: string
          lemon_squeezy_customer_id?: string
          lemon_squeezy_order_id?: string | null
          lemon_squeezy_subscription_id?: string
          lemon_squeezy_variant_id?: string | null
          payment_failed_at?: string | null
          payment_provider_config_id?: string | null
          plan_id?: string | null
          portal_url?: string | null
          scheduled_change_at?: string | null
          scheduled_plan_id?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_payment_provider_config_id_fkey"
            columns: ["payment_provider_config_id"]
            isOneToOne: false
            referencedRelation: "payment_provider_config"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_scheduled_plan_id_fkey"
            columns: ["scheduled_plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      webhook_events: {
        Row: {
          attempts: number
          event_id: string
          event_name: string
          id: string
          last_error: string | null
          payload: Json | null
          processed_at: string | null
          provider: string
          received_at: string
        }
        Insert: {
          attempts?: number
          event_id: string
          event_name: string
          id?: string
          last_error?: string | null
          payload?: Json | null
          processed_at?: string | null
          provider: string
          received_at?: string
        }
        Update: {
          attempts?: number
          event_id?: string
          event_name?: string
          id?: string
          last_error?: string | null
          payload?: Json | null
          processed_at?: string | null
          provider?: string
          received_at?: string
        }
        Relationships: []
      }
      whatsapp_numbers: {
        Row: {
          connection_status: string
          consecutive_send_failures: number
          cooldown_until: string | null
          created_at: string
          current_user_count: number
          id: string
          last_send_failure_at: string | null
          last_synced_at: string | null
          max_user_capacity: number
          notes: string | null
          phone_number: string
          qr_code: string | null
          status: Database["public"]["Enums"]["wa_number_status"]
          updated_at: string
          wasender_instance_id: string | null
          wasender_session_api_key: string | null
          webhook_events_synced_at: string | null
          webhook_secret: string | null
        }
        Insert: {
          connection_status?: string
          consecutive_send_failures?: number
          cooldown_until?: string | null
          created_at?: string
          current_user_count?: number
          id?: string
          last_send_failure_at?: string | null
          last_synced_at?: string | null
          max_user_capacity?: number
          notes?: string | null
          phone_number: string
          qr_code?: string | null
          status?: Database["public"]["Enums"]["wa_number_status"]
          updated_at?: string
          wasender_instance_id?: string | null
          wasender_session_api_key?: string | null
          webhook_events_synced_at?: string | null
          webhook_secret?: string | null
        }
        Update: {
          connection_status?: string
          consecutive_send_failures?: number
          cooldown_until?: string | null
          created_at?: string
          current_user_count?: number
          id?: string
          last_send_failure_at?: string | null
          last_synced_at?: string | null
          max_user_capacity?: number
          notes?: string | null
          phone_number?: string
          qr_code?: string | null
          status?: Database["public"]["Enums"]["wa_number_status"]
          updated_at?: string
          wasender_instance_id?: string | null
          wasender_session_api_key?: string | null
          webhook_events_synced_at?: string | null
          webhook_secret?: string | null
        }
        Relationships: []
      }
      whatsapp_otps: {
        Row: {
          attempts: number
          code_hash: string
          consumed: boolean
          created_at: string
          expires_at: string
          id: string
          locked_until: string | null
          phone_number: string
          purpose: string
          user_id: string | null
        }
        Insert: {
          attempts?: number
          code_hash: string
          consumed?: boolean
          created_at?: string
          expires_at: string
          id?: string
          locked_until?: string | null
          phone_number: string
          purpose?: string
          user_id?: string | null
        }
        Update: {
          attempts?: number
          code_hash?: string
          consumed?: boolean
          created_at?: string
          expires_at?: string
          id?: string
          locked_until?: string | null
          phone_number?: string
          purpose?: string
          user_id?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      check_session_access: {
        Args: { _user_id: string }
        Returns: {
          account_status: Database["public"]["Enums"]["account_status"]
          allowed: boolean
          plan_status: Database["public"]["Enums"]["plan_status"]
          reason: string
        }[]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      merge_user_into: {
        Args: { _from: string; _into: string }
        Returns: undefined
      }
    }
    Enums: {
      account_status: "active" | "suspended" | "disabled" | "deleted"
      app_role: "user" | "superadmin"
      conversation_state:
        | "new"
        | "awaiting_content"
        | "awaiting_flashcard_count"
        | "awaiting_time_gap"
        | "processing"
        | "session_active"
        | "general"
      delivery_item_type: "flashcard" | "quiz"
      delivery_status: "pending" | "sent" | "failed"
      message_direction: "inbound" | "outbound"
      message_type: "text" | "poll" | "document" | "image" | "template"
      plan_status: "active" | "past_due" | "cancelled" | "suspended"
      session_content_type: "youtube" | "pdf"
      session_status:
        | "processing"
        | "active"
        | "paused"
        | "completed"
        | "failed"
        | "cancelled"
      wa_number_status: "active" | "restricted" | "suspended" | "migrated"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      account_status: ["active", "suspended", "disabled", "deleted"],
      app_role: ["user", "superadmin"],
      conversation_state: [
        "new",
        "awaiting_content",
        "awaiting_flashcard_count",
        "awaiting_time_gap",
        "processing",
        "session_active",
        "general",
      ],
      delivery_item_type: ["flashcard", "quiz"],
      delivery_status: ["pending", "sent", "failed"],
      message_direction: ["inbound", "outbound"],
      message_type: ["text", "poll", "document", "image", "template"],
      plan_status: ["active", "past_due", "cancelled", "suspended"],
      session_content_type: ["youtube", "pdf"],
      session_status: [
        "processing",
        "active",
        "paused",
        "completed",
        "failed",
        "cancelled",
      ],
      wa_number_status: ["active", "restricted", "suspended", "migrated"],
    },
  },
} as const
